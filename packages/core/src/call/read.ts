/**
 * One read: a call encoded, asked of a reader, and its answer decoded. The same for every
 * reader: `Call.batching`, `Call.direct` and `Call.reader` are given it (`complete.ts`).
 */
import { Context, Effect } from "effect";
import { fromCodec } from "../abi/codec/parameters.ts";
import * as Internal from "../contract/internal/call.ts";
import { decode as revertOf } from "../contract/internal/error.ts";
import type * as Revert from "../contract/Revert.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import type { Reader, ReadOptions, Request } from "./Call.ts";

export { resultOf } from "../contract/internal/call.ts";

const none: ReadOptions = {};

/**
 * How the reads inside an effect are made, as the piped options said it around them:
 * `Call.block`, `Call.from`, `Call.gas`, `Call.stateOverride`, `Call.blockOverride`,
 * `Call.unbatched`. What a verb is given as its argument wins.
 */
export const Options: Context.Reference<ReadOptions> = Context.Reference<ReadOptions>(
  "@ethect/core/Call/Options",
  { defaultValue: () => none },
);

/**
 * Two sets of options as one: a key `nearer` sets wins, and a key it leaves `undefined` is not
 * set, so what `further` said holds.
 */
export const merge = (further: ReadOptions, nearer: ReadOptions): ReadOptions => {
  if (further === none) return nearer;
  const merged: Record<string, unknown> = { ...further };
  for (const [key, option] of Object.entries(nearer)) {
    if (option !== undefined) merged[key] = option;
  }
  return merged;
};

/**
 * A read the library makes for itself, as ENS does: told nothing by the options piped around
 * it. It is at the latest block, free to join a batch, unless its own options say otherwise.
 */
export const unpiped = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Options, none);

/**
 * A call that reads the state of the chain itself, as `Call.blockNumber`
 * does, says which: a reader may have a plain method for it.
 */
export interface OfState {
  readonly state: NonNullable<Request["state"]>;
}

const isOfState = (call: object): call is OfState => "state" in call;

/** What a read sets of the options that make it a call of its own. An option left `undefined` is not set. */
const alone = ({ from, gas, stateOverride, blockOverride }: ReadOptions) =>
  Object.fromEntries(
    Object.entries({ from, gas, stateOverride, blockOverride }).filter(
      ([, option]) => option !== undefined,
    ),
  ) as Pick<Request, "from" | "gas" | "stateOverride" | "blockOverride">;

/**
 * The request of a read: the call encoded, at the block the options say, else the latest.
 * What was piped around the read is merged with what its verb was given, which wins; a key
 * given as `undefined` is not set, and what was piped holds. A
 * sender, a gas limit or an override keeps it out of a batch, since a batch is one call from
 * one sender.
 */
export const requestOf: (
  call: Internal.Any,
  options?: ReadOptions,
) => Effect.Effect<Request, unknown> = Effect.fnUntraced(function* (call, given) {
  // an `AbiError`, or the error of a type of your own: what the read's type says it fails with
  const { to, data } = yield* fromCodec(Internal.encode(call));
  const said = yield* Options;
  const options = given === undefined ? said : merge(said, given);
  const set = alone(options);
  return {
    to,
    data,
    block: options.block ?? "latest",
    ...set,
    batch: (options.batch ?? true) && Object.keys(set).length === 0,
    ...(isOfState(call) ? { state: call.state } : {}),
  };
});

/** What a call that reverted fails with: an error its function declares, or a plain revert. */
export const failureOf = <E>(call: Internal.Any, data: Hex.Hex): E | Revert.Revert =>
  revertOf(Internal.errorsOf(call), data) as E | Revert.Revert;

/**
 * The read of a call by a reader: its request asked with `call`, and the answer decoded. What
 * the function returns, or the error it reverts with. Raw bytes give the bytes returned.
 *
 * ```text
 * service   Transport
 * RPC       what the reader's `call` sends: with the reader that batches, eth_call to
 *           Multicall3 aggregate3 with the other reads of the same window
 * ```
 */
export const readBy =
  (reader: Pick<Reader, "call">): Reader["read"] =>
  (call: Internal.Any, options?: ReadOptions): Effect.Effect<any, any, Transport.Transport> =>
    Effect.flatMap(requestOf(call, options), (request) =>
      Effect.flatMap(
        Effect.catchTag(reader.call(request), "RevertUnknown", (revert) =>
          Effect.fail(failureOf(call, revert.data)),
        ),
        (data) => fromCodec(Internal.resultOf(call, data)),
      ),
    );
