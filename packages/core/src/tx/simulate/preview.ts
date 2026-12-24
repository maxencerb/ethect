/**
 * `Tx.preview`: what calls change for an account, read before them and after them in one block.
 *
 * ```text
 * eth_simulateV1, one block     read, the calls, read
 *   the first request           ether, the tokens named, and the target of each call
 *   its logs say what moved     nothing else: done
 *   the second request          the same with what was found. What appears only there is `unread`
 * read                          contracts/Reader.sol, at an address nobody has: a list of reads,
 *                               each a STATICCALL with a limit of gas
 * ```
 */
import { Effect, Result } from "effect";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import { string } from "../../abi/types/elementary.ts";
import { type Call, encode } from "../../call/Call.ts";
import { Options as Reading } from "../../call/read.ts";
import type * as Fn from "../../contract/Fn.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { runtime } from "../../internal/bytecode/Reader.ts";
import type { Input } from "../../internal/calls.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type * as Transport from "../../transport/service.ts";
import { type TxReverted, TxUnsupported } from "../errors.ts";
import { Options as Sending } from "../options.ts";
import type { Change, Preview, PreviewOptions } from "../Tx.ts";
import { NotServed, type Outcome, type Simulated } from "./outcome.ts";
import { pack, unpackAll } from "./pack.ts";
import { settle, withoutCode } from "./simulate.ts";
import * as SimulateV1 from "./simulateV1.ts";

// Declared in the file of their module, `Tx`.
export type { Change, Preview, PreviewOptions } from "../Tx.ts";

/** Where the reader is placed: an address nobody has. */
const READER = "0x7265616465720000000000000000000000000001" as Address.Address;

/** The most gas one read may use: a contract that burns what it is given takes it from no other. */
const MOST = 1_000_000n;

/**
 * What the reads and the logs are told by, as `Erc20`, `Erc721` and `Erc1155` derive it from
 * their signatures. A test compares them.
 */
export const known = {
  balanceOf: "0x70a08231",
  ownerOf: "0x6352211e",
  balanceOfId: "0x00fdd58e",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  Transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  TransferSingle: "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
  TransferBatch: "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb",
} as const;

/** Something an account may hold in a contract. `id` is a word, as the logs have it. */
interface Asset {
  readonly kind: "erc20" | "erc721" | "erc1155";
  readonly token: Address.Address;
  readonly id: string;
}

/** Assets, each once. */
type Assets = ReadonlyMap<string, Asset>;

const assets = (list: ReadonlyArray<Asset>): Assets =>
  new Map(list.map((asset) => [asset.kind + asset.token + asset.id, asset]));

const erc20 = (token: Address.Address): Asset => ({ kind: "erc20", token, id: "" });

/** An address as one word, without its `0x`. */
const wordOf = (address: Address.Address): string => address.slice(2).padStart(64, "0");

/** The ids of a `TransferBatch`: the first of its two arrays. None in data that is not that. */
const idsOf = (words: ReadonlyArray<string>): ReadonlyArray<string> => {
  const at = Number.parseInt(words[0] ?? "", 16) / 32;
  return words.slice(at + 1, at + 1 + Number.parseInt(words[at] ?? "", 16));
};

/**
 * What a log says may have moved for an account. An id that is a topic makes a `Transfer` one of
 * ERC-721. The others are read as ERC-20's, also when they have no topic, as old tokens do.
 */
const movedBy =
  (account: string) =>
  ({ address: token, topics, data }: Log.Log): ReadonlyArray<Asset> => {
    if (![...topics, data].some((part) => part.includes(account))) return [];
    const words = data.slice(2).match(/.{64}/g) ?? [];
    const erc1155 = (id: string): Asset => ({ kind: "erc1155", token, id });
    switch (topics[0]) {
      case known.Transfer:
        return topics.length === 4
          ? [{ kind: "erc721", token, id: topics[3]!.slice(2) }]
          : [erc20(token)];
      case known.TransferSingle:
        return words.slice(0, 1).map(erc1155);
      case known.TransferBatch:
        return idsOf(words).map(erc1155);
      default:
        return [];
    }
  };

/** The call that reads how much of an asset an account has: who owns it, for an ERC-721. */
const readOf =
  (account: string) =>
  ({ kind, token, id }: Asset) => {
    const data: Hex.Hex =
      kind === "erc20"
        ? `${known.balanceOf}${account}`
        : kind === "erc721"
          ? `${known.ownerOf}${id}`
          : `${known.balanceOfId}${account}${id}`;
    return { to: token, data, value: MOST };
  };

/**
 * How much of an asset a read says: `null` when there is nothing to hold it, no contract yet or
 * an id with no owner, and `undefined` when the answer is no amount.
 */
const amountIn = (
  { kind }: Asset,
  { success, data }: Outcome,
  account: string,
): bigint | null | undefined => {
  if (success ? data === "0x" : kind === "erc721") return null;
  if (!success || Hex.size(data) < 32) return undefined;
  const word = data.slice(2, 66);
  return kind === "erc721" ? BigInt(word === account) : BigInt(`0x${word}`);
};

/** What a contract says its symbol is: a string, or 32 bytes for a token older than the standard. */
const symbolIn = ({ success, data }: Outcome): string | undefined => {
  const bytes = Result.getOrUndefined(Hex.toBytesResult(data));
  if (!success || bytes === undefined) return undefined;
  const decoded = decodeParameters([string], bytes);
  if (Result.isSuccess(decoded)) return decoded.success[0] as string;
  const end = bytes.indexOf(0);
  return bytes.length === 32
    ? new TextDecoder().decode(bytes.subarray(0, end === -1 ? 32 : end))
    : undefined;
};

/** What a contract says its decimals are, when they are a `uint8`. */
const decimalsIn = ({ success, data }: Outcome): number | undefined => {
  const value = success ? Number(data) : 256;
  return value < 256 ? value : undefined; // no data is `NaN`, which is not
};

const moved = (before: bigint, after: bigint) => ({ before, after, diff: after - before });

/** One request: the calls, between two reads of what is wanted. */
const look = Effect.fnUntraced(function* (
  simulated: Simulated,
  account: string,
  wanted: Assets,
  metadata: boolean,
) {
  const list = [...wanted.values()];
  const contracts = metadata ? [...new Set(list.map(({ token }) => token))] : [];
  const data = pack([
    { to: READER, data: `0x${account}`, value: MOST },
    ...list.map(readOf(account)),
    ...contracts.flatMap((to) => [
      { to, data: known.symbol, value: MOST },
      { to, data: known.decimals, value: MOST },
    ]),
  ]);
  const answer = yield* SimulateV1.run({
    ...simulated,
    stateOverride: { ...simulated.stateOverride, [READER]: { code: runtime } },
    around: { to: READER, data },
  });
  const outcomes = answer.outcomes.slice(1, -1);
  const gas = answer.gas!.slice(1, -1);
  // The failure of a call is the failure of the whole: what the others moved is not looked at.
  if (!outcomes.every(({ success }) => success)) {
    return { outcomes, gas, changes: [], unread: [], found: assets([]) };
  }

  const count = 1 + list.length + 2 * contracts.length;
  const read = ({ success, data, cause }: Outcome) => {
    const amounts = success ? unpackAll(data) : undefined;
    if (amounts?.length === count && amounts[0]!.success) return Effect.succeed(amounts);
    const said = cause ? ` (${cause.message})` : "";
    const why = success
      ? "the node did not run the code that reads the balances"
      : `the balances could not be read${said}`;
    return Effect.fail(new NotServed({ why, lasting: false }));
  };
  const before = yield* read(answer.outcomes[0]!);
  const after = yield* read(answer.outcomes.at(-1)!);
  const symbols = new Map(
    contracts.map((token, index) => {
      const at = 1 + list.length + 2 * index;
      return [
        token,
        { symbol: symbolIn(after[at]!), decimals: decimalsIn(after[at + 1]!) },
      ] as const;
    }),
  );
  const ether = moved(BigInt(before[0]!.data), BigInt(after[0]!.data));
  const changes: Array<Change> = ether.diff === 0n ? [] : [{ _tag: "Ether", ...ether }];
  const unread: Array<Asset> = [];
  list.forEach((asset, index) => {
    const was = amountIn(asset, before[index + 1]!, account);
    const is = amountIn(asset, after[index + 1]!, account);
    if (was === undefined || is === undefined || (was === null && is === null)) {
      unread.push(asset);
      return;
    }
    const amounts = moved(was ?? 0n, is ?? 0n);
    if (amounts.diff === 0n) return;
    const { token, id } = asset;
    const said = symbols.get(token);
    changes.push(
      asset.kind === "erc20"
        ? { _tag: "Token", token, ...amounts, ...said }
        : {
            _tag: "Nft",
            token,
            id: BigInt(`0x${id}`),
            ...amounts,
            ...(said && { symbol: said.symbol }),
          },
    );
  });
  const found = assets(outcomes.flatMap(({ logs = [] }) => logs.flatMap(movedBy(account))));
  return { outcomes, gas, changes, unread, found };
});

/** Runs the calls between two reads, again with what their logs say moved when it was not read. */
const measure = Effect.fnUntraced(function* (
  simulated: Simulated,
  account: string,
  named: ReadonlyArray<Address.Address>,
  metadata: boolean,
) {
  const targets = simulated.calls.flatMap(({ to }) => (to ? [to] : []));
  let wanted = assets([...named, ...targets].map(erc20));
  let seen = yield* look(simulated, account, wanted, metadata);
  const isNew = ([key]: readonly [string, Asset]) => !wanted.has(key);
  const more = [...seen.found].filter(isNew);
  if (more.length > 0) {
    wanted = new Map([...wanted, ...more]);
    seen = yield* look(simulated, account, wanted, metadata);
  }
  const { outcomes, gas, found } = seen;
  const late = [...found].filter(isNew).map(([, asset]) => asset);

  // The balance of a contract of NFTs is how many of them the account has: each is in the list.
  const ids = new Set([...found.values()].filter(({ id }) => id !== "").map(({ token }) => token));
  const counts = (token: Address.Address) => ids.has(token) && !found.has(`erc20${token}`);
  // The target of a call is often no token: nothing is said of it, unless it moved one.
  const said = ({ kind, token }: Asset) =>
    kind !== "erc20" || (!counts(token) && (named.includes(token) || found.has(`erc20${token}`)));
  return {
    outcomes,
    gas,
    changes: seen.changes.filter((change) => change._tag !== "Token" || !counts(change.token)),
    unread: [...new Set([...seen.unread, ...late].filter(said).map(({ token }) => token))],
  };
});

/**
 * Runs the calls as `Tx.simulate` does, and says what they change for an account: its ether, its
 * tokens and its NFTs, each read before the calls and after them. Sends nothing, needs no signer.
 *
 * The tokens are found in the events of the calls, in their targets and in `tokens`. The account
 * is the sender, unless `account` says another. What is piped around holds as for `Tx.simulate`.
 *
 * ```text
 * service   Transport
 * RPC       eth_simulateV1, and a second time when an event names a token that was not read.
 *           Then eth_getCode of an ERC-20 whose transfer, approve or transferFrom returned nothing
 * ```
 */
export const preview: <
  const I extends Call<any, any, any> | ReadonlyArray<Call<any, any, any>>,
  const Metadata extends boolean = false,
>(
  calls: I,
  options?: PreviewOptions<Metadata>,
) => Effect.Effect<
  Preview<
    I extends ReadonlyArray<Call<any, any, any>> ? I : readonly [I],
    Metadata extends true ? Change.Described : Change
  >,
  | TxReverted<
      (I extends ReadonlyArray<infer C> ? C : I) extends infer U
        ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
          ? E
          : never
        : never
    >
  // what a type of your own in the calls fails with
  | ((I extends ReadonlyArray<infer C> ? C : I) extends infer U
      ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
        ? F
        : never
      : never)
  | TxUnsupported
  | AbiError
  | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (
  calls: Input,
  options?: PreviewOptions,
  // what each call returns and declares is said by the signature
): Effect.fn.Return<any, any, any> {
  const list: ReadonlyArray<Call<unknown, any>> = Array.isArray(calls) ? calls : [calls];
  const reading = yield* Reading;
  const from = options?.from ?? (yield* Sending).from ?? Address.zero;
  const simulated: Simulated = {
    from,
    calls: yield* Effect.forEach(list, encode),
    block: options?.block ?? reading.block ?? "latest",
    stateOverride: options?.stateOverride ?? reading.stateOverride,
  };
  if (list.length === 0) return { results: [], gas: [], changes: [], unread: [] };
  const { outcomes, gas, changes, unread } = yield* measure(
    simulated,
    wordOf(options?.account ?? from),
    options?.tokens ?? [],
    options?.metadata ?? false,
  ).pipe(
    Effect.catchTag("NotServed", ({ why }) =>
      Effect.fail(
        new TxUnsupported({
          reason: "simulation",
          message: `The calls cannot be previewed: ${why}. \`Tx.simulate\` can run them on such a node, and says nothing of the balances`,
        }),
      ),
    ),
  );
  const missing = yield* withoutCode(list, outcomes, simulated, "simulateV1", undefined);
  return { results: yield* settle(list, outcomes, missing), gas, changes, unread };
});
