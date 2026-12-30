/**
 * `Tx.preview`: what calls change for an account, and what they let others take, read before them
 * and after them in one block.
 *
 * ```text
 * eth_simulateV1, one block     read, the calls, read
 *   the first request           ether, the tokens named, and the target of each call
 *   its logs say what moved     nothing else: done
 *   the second request          the same with what was found. What appears only there is `unread`.
 *                               Asked too when the node gives back fees that it did not take: the
 *                               balance of who sends has them, so ether is told from its transfers
 *   the gas limits              room.ts: the calls again, alone, on a chain that runs Glamsterdam
 * read                          contracts/Reader.sol, at an address nobody has: a list of reads,
 *                               each a STATICCALL with a limit of gas
 * what is read, and told        assets.ts
 * ```
 */
import { Effect } from "effect";
import type { Call } from "../../call/Call.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { runtime } from "../../internal/bytecode/Reader.ts";
import type { Input } from "../../internal/calls.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { SignerError } from "../../signer/errors.ts";
import type { Sender } from "../../signer/service.ts";
import type * as Transport from "../../transport/service.ts";
import { TxUnsupported } from "../errors.ts";
import type {
  Reverted,
  Fails,
  Given,
  Preview,
  PreviewOptions,
  Reverts,
  Simulatable,
} from "../Tx.ts";
import * as Assets from "./assets.ts";
import { NotServed, type Outcome, type Simulated } from "./outcome.ts";
import { pack, type Packed, unpackAll } from "./pack.ts";
import { settle, simulatedOf, withoutCode } from "./simulate.ts";
import * as SimulateV1 from "./simulateV1.ts";

// Declared in the file of their module, `Tx`.
export type { Approval, Change, Preview, PreviewOptions, Unread } from "../Tx.ts";

/** Where the reader is placed: an address nobody has. */
const READER = "0x7265616465720000000000000000000000000001" as Address.Address;
/**
 * Who calls it, and nobody pays: what it has after the calls and had not before is a fee that the
 * node gives back and never took. Those of Mantle and Katana do that for whoever sends a call.
 */
const ASKER = "0x7265616465720000000000000000000000000002" as Address.Address;

/** To the reader itself, a word is an address whose ether it returns. */
const etherOf = (word: string): Packed => ({ to: READER, data: `0x${word}`, value: 100_000n });

const nothing = { changes: [], approvals: [], unread: [] };

const refused = (why: string) => Effect.fail(new NotServed({ why, lasting: false }));

/** What is said when the reads run out of gas, or leave none to what comes after them. */
const tooMuch = (said: string | undefined) =>
  refused(
    `reading what the contracts of the calls hold takes more gas than the node gives${said ? ` (${said})` : ""}`,
  );

/**
 * One request: the calls, between two reads of what is wanted. With `traceTransfers`, how much ether
 * moved is what its transfers say.
 */
const look = Effect.fnUntraced(function* (
  simulated: Simulated,
  account: string,
  wanted: Assets.Items,
  metadata: boolean,
) {
  const list = [...wanted.values()];
  const contracts = metadata ? [...new Set(list.map(({ token }) => token))] : [];
  const reads = [...list.map(Assets.readOf(account)), ...contracts.flatMap(Assets.describe)];
  const balances = [account, Assets.wordOf(ASKER)].map(etherOf);
  const data = pack([...balances, ...reads]);
  const answer = yield* SimulateV1.between(
    { ...simulated, stateOverride: { ...simulated.stateOverride, [READER]: { code: runtime } } },
    // not from the sender: the address of a contract that it creates comes from its nonce
    { from: ASKER, to: READER, data },
  ).pipe(
    // the answer is read digit by digit below: its hex is checked in full first
    Hex.withCheck("strict"),
    Effect.catchReasons("RpcError", {
      IntrinsicGasTooLow: (_, { message }) => tooMuch(message),
      BlockGasLimitExceeded: (_, { message }) => tooMuch(message),
    }),
  );
  const { outcomes, limits } = answer;
  // The failure of a call is the failure of the whole: what the others moved is not looked at.
  if (!outcomes.every(({ success }) => success)) {
    return { limits, ...nothing, found: Assets.items([]), credits: false };
  }
  if (!outcomes.every(({ logs }) => logs)) {
    return yield* refused("the node gives no logs, which say what moves");
  }

  const read = (outcome: Outcome | undefined) => {
    if (!outcome?.success) return tooMuch(outcome?.cause?.message);
    const amounts = unpackAll(outcome.data);
    const ether = amounts?.[0];
    return amounts?.length === balances.length + reads.length &&
      ether?.success &&
      Hex.size(ether.data) === 32
      ? Effect.succeed({
          ether: BigInt(ether.data),
          asker: amounts[1]!.data,
          read: amounts.slice(2),
        })
      : refused("the node did not run the code that reads the balances");
  };
  const before = yield* read(answer.before);
  const after = yield* read(answer.after);
  const logs = outcomes.flatMap(({ logs }) => logs!);
  const found = Assets.items(logs.flatMap(Assets.namedBy(account)));
  // what was read in case it is a token is one, when an event says so
  const sure = Assets.items([...list, ...found.values()]);
  const readings = [...wanted].map(([key, item], index) => ({
    item: sure.get(key)!,
    before: Assets.amountIn(item, before.read[index]!, account),
    after: Assets.amountIn(item, after.read[index]!, account),
  }));
  const described = new Map(
    contracts.map((token, index) => {
      const at = list.length + 2 * index;
      return [token, Assets.describedBy(after.read[at]!, after.read[at + 1]!)] as const;
    }),
  );
  const transferred = before.ether + Assets.paid(account, logs);
  const ether = Assets.moved(before.ether, simulated.traceTransfers ? transferred : after.ether);
  const { changes, approvals, unread } = Assets.tell(readings, described);
  return {
    limits,
    changes: ether.diff === 0n ? changes : [{ _tag: "Ether" as const, ...ether }, ...changes],
    approvals,
    unread,
    found,
    credits: before.asker !== after.asker,
  };
});

/**
 * Runs the calls between two reads, and once more when their logs name what was not read, or when
 * the balance of who sends has more in it than what moved.
 */
const measure = Effect.fnUntraced(function* (
  simulated: Simulated,
  account: string,
  named: ReadonlyArray<Address.Address>,
  metadata: boolean,
) {
  const targets = simulated.calls.flatMap(({ to }) => (to ? [Assets.perhaps(to)] : []));
  const wanted = Assets.items([
    ...named.map((token) => Assets.item("erc20", token)),
    ...targets,
    ...simulated.calls.flatMap(Assets.allowedBy(account)),
  ]);
  const seen = yield* look(simulated, account, wanted, metadata);
  const { credits, found } = seen;
  if (!credits && [...found.keys()].every((key) => wanted.has(key))) {
    return { ...seen, ...(yield* seen.limits) };
  }
  const all = Assets.items([...wanted.values(), ...found.values()]);
  const traced = { ...simulated, traceTransfers: credits };
  const again = yield* look(traced, account, all, metadata);
  // a contract that names others each time it runs: they are not chased, they are said
  const late = [...again.found].filter(([key]) => !all.has(key)).map(([, item]) => item);
  return {
    ...again,
    ...(yield* again.limits),
    unread: [...again.unread, ...late.map(Assets.unreadOf)],
  };
});

/**
 * Runs the calls as `Tx.simulate` does, and says what they change for an account: its ether, its
 * tokens and its NFTs, each read before the calls and after them, and what somebody else may take
 * from it from then on. Sends nothing. The sender is the one of `Tx.simulate`: `from`, else the one
 * of `Tx.from`, else the first account of the signer. With `{ from }` no signer is needed.
 *
 * The tokens are found in the events of the calls, in their targets and in `tokens`. The account
 * is the sender, unless `account` says another. What is piped around holds as for `Tx.simulate`.
 *
 * An empty list does not say the calls are safe: `unread` has what could not be read, and a
 * permission given by a signature, or in a contract that is no token, is in no list.
 *
 * ```text
 * service   Transport, and Sender when no `from` is given
 * RPC       eth_simulateV1, and a second time when an event names what was not read, or when the
 *           node gives back a fee that it did not take: Mantle's and Katana's do. Since
 *           Glamsterdam, again until each call has room for the gas that comes back, as `Tx.simulate`.
 *           Then eth_getCode of an ERC-20 whose transfer, approve or transferFrom returned nothing
 * ```
 */
export const preview: <
  const I extends Simulatable | ReadonlyArray<Simulatable>,
  const O extends PreviewOptions = {},
>(
  calls: I,
  options?: Given<PreviewOptions, O>,
) => Effect.Effect<
  Preview<
    I extends ReadonlyArray<unknown> ? I : readonly [I],
    O extends { readonly metadata: infer M extends boolean }
      ? M
      : "metadata" extends keyof O
        ? boolean
        : false
  >,
  | Reverted<Reverts<I>>
  // what a type of your own in the calls fails with
  | Fails<I>
  | TxUnsupported
  | AbiError
  | Transport.Error
  // who sends is asked of the signer, unless it is given
  | (O extends { readonly from: Address.Address } ? never : SignerError),
  Transport.Transport | (O extends { readonly from: Address.Address } ? never : Sender)
> = Effect.fnUntraced(function* (
  calls: Input,
  options?: PreviewOptions,
  // what each call returns and declares is said by the signature
): Effect.fn.Return<any, any, any> {
  const list: ReadonlyArray<Call<unknown, any>> = Array.isArray(calls) ? calls : [calls];
  const simulated = yield* simulatedOf(list, options);
  if (list.length === 0) return { results: [], gas: [], ...nothing };
  const { outcomes, gas, changes, approvals, unread } = yield* measure(
    simulated,
    Assets.wordOf(options?.account ?? simulated.from),
    options?.tokens ?? [],
    options?.metadata ?? false,
  ).pipe(
    Effect.catchTag("NotServed", ({ why }) =>
      Effect.fail(
        new TxUnsupported({
          reason: { _tag: "Simulation" },
          message: `The calls cannot be previewed: ${why}. \`Tx.simulate\` runs them without reading what they move`,
        }),
      ),
    ),
  );
  const missing = yield* withoutCode(list, outcomes, simulated, "simulateV1", undefined);
  const results = yield* settle(list, outcomes, simulated, missing);
  return { results, gas, changes, approvals, unread };
}) as never;
