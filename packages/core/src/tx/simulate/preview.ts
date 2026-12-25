/**
 * `Tx.preview`: what calls change for an account, and what they let others take, read before them
 * and after them in one block.
 *
 * ```text
 * eth_simulateV1, one block     read, the calls, read
 *   the first request           ether, the tokens named, and the target of each call
 *   its logs say what moved     nothing else: done
 *   the second request          the same with what was found. What appears only there is `unread`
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
import * as Address from "../../primitives/Address.ts";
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
import { pack, unpackAll } from "./pack.ts";
import { settle, simulatedOf, withoutCode } from "./simulate.ts";
import * as SimulateV1 from "./simulateV1.ts";

// Declared in the file of their module, `Tx`.
export type { Approval, Change, Preview, PreviewOptions, Unread } from "../Tx.ts";

/** Where the reader is placed: an address nobody has. */
const READER = "0x7265616465720000000000000000000000000001" as Address.Address;

const nothing = { changes: [], approvals: [], unread: [] };

const refused = (why: string) => Effect.fail(new NotServed({ why, lasting: false }));

/** What is said when the reads run out of gas, or leave none to what comes after them. */
const tooMuch = (said: string | undefined) =>
  refused(
    `reading what the contracts of the calls hold takes more gas than the node gives${said ? ` (${said})` : ""}`,
  );

/** One request: the calls, between two reads of what is wanted. */
const look = Effect.fnUntraced(function* (
  simulated: Simulated,
  account: string,
  wanted: Assets.Items,
  metadata: boolean,
) {
  const list = [...wanted.values()];
  const contracts = metadata ? [...new Set(list.map(({ token }) => token))] : [];
  const reads = [...list.map(Assets.readOf(account)), ...contracts.flatMap(Assets.describe)];
  // ether first: to the reader itself, a word is an address whose ether it returns
  const data = pack([{ to: READER, data: `0x${account}`, value: 100_000n }, ...reads]);
  const answer = yield* SimulateV1.run(
    { ...simulated, stateOverride: { ...simulated.stateOverride, [READER]: { code: runtime } } },
    // from the zero address: the nonce of the sender, which makes the address of a contract it
    // creates, stays as it is
    { from: Address.zero, to: READER, data },
  ).pipe(
    // the answer is read digit by digit below: its hex is checked in full first
    Hex.withCheck("strict"),
    Effect.catchReasons("RpcError", {
      IntrinsicGasTooLow: (_, { message }) => tooMuch(message),
      BlockGasLimitExceeded: (_, { message }) => tooMuch(message),
    }),
  );
  const { outcomes } = answer;
  const gas = answer.gas!;
  // The failure of a call is the failure of the whole: what the others moved is not looked at.
  if (!outcomes.every(({ success }) => success)) {
    return { outcomes, gas, ...nothing, found: Assets.items([]) };
  }
  if (!outcomes.every(({ logs }) => logs)) {
    return yield* refused("the node gives no logs, which say what moves");
  }

  const read = (outcome: Outcome | undefined) => {
    if (!outcome?.success) return tooMuch(outcome?.cause?.message);
    const amounts = unpackAll(outcome.data);
    return amounts?.length === reads.length + 1 && amounts[0]!.success
      ? Effect.succeed(amounts)
      : refused("the node did not run the code that reads the balances");
  };
  const before = yield* read(answer.before);
  const after = yield* read(answer.after);
  const found = Assets.items(
    outcomes.flatMap(({ logs }) => logs!.flatMap(Assets.namedBy(account))),
  );
  // what was read in case it is a token is one, when an event says so
  const sure = Assets.items([...list, ...found.values()]);
  const readings = [...wanted].map(([key, item], index) => ({
    item: sure.get(key)!,
    before: Assets.amountIn(item, before[index + 1]!, account),
    after: Assets.amountIn(item, after[index + 1]!, account),
  }));
  const described = new Map(
    contracts.map((token, index) => {
      const at = 1 + list.length + 2 * index;
      return [token, Assets.describedBy(after[at]!, after[at + 1]!)] as const;
    }),
  );
  const ether = Assets.moved(BigInt(before[0]!.data), BigInt(after[0]!.data));
  const { changes, approvals, unread } = Assets.tell(readings, described);
  return {
    outcomes,
    gas,
    changes: ether.diff === 0n ? changes : [{ _tag: "Ether" as const, ...ether }, ...changes],
    approvals,
    unread,
    found,
  };
});

/** Runs the calls between two reads, again with what their logs name when it was not read. */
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
  if ([...seen.found.keys()].every((key) => wanted.has(key))) return seen;
  const all = Assets.items([...wanted.values(), ...seen.found.values()]);
  const again = yield* look(simulated, account, all, metadata);
  // a contract that names others each time it runs: they are not chased, they are said
  const late = [...again.found].filter(([key]) => !all.has(key)).map(([, item]) => item);
  return { ...again, unread: [...again.unread, ...late.map(Assets.unreadOf)] };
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
 * RPC       eth_simulateV1, and a second time when an event names what was not read.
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
