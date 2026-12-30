/**
 * How the lookups read: at the latest block, offchain lookups followed, and failing as ENS does.
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import { type Following, unfollowed } from "../call/ccip/following.ts";
import { readBy, unpiped } from "../call/read.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Transport from "../transport/service.ts";
import { type EnsError, gateway, resolver } from "./errors.ts";

/**
 * Reads a call at the latest block, with a reader that follows offchain
 * lookups. A read of ENS is the library's own: the read options piped around a
 * lookup (`Call.block`, `Call.from`, `Call.gas`, an override, `Call.unbatched`)
 * do not reach it.
 *
 * `Call.Reader` says a reader fails with a revert or with a transport's
 * failure. This one can also fail with an `EnsError`, and the read of a call
 * passes on a failure it does not know as it is: the cast is where the types of
 * the two are joined.
 */
export const read = ({ call }: Following) => {
  const how = {
    call: (request: Call.Request) =>
      Effect.catchTag(call(request), "Unanswered", ({ by, message }) =>
        Effect.fail(by === "gateway" ? gateway(message) : resolver(message)),
      ),
  };
  const reading = readBy(how as Pick<Call.Reader, "call">);
  return <A, E>(
    call: Call.View<A, E>,
  ): Effect.Effect<A, E | Call.Error | EnsError, Transport.Transport> => unpiped(reading(call));
};

/**
 * Runs a call that writes as an account would send it, with `eth_call`: what it returns, or the
 * error it reverts with. Alone, at the latest block, and told nothing by the options piped around.
 * An offchain lookup it reverts with is the revert it would be for the transaction: none is followed.
 */
export const attempt = (reader: Pick<Call.Reader, "call">) => {
  const reading = readBy(unfollowed(reader));
  return <A, E>(
    call: Call.Write<A, E>,
    account: Address.Address,
  ): Effect.Effect<A, E | Call.Error, Transport.Transport> =>
    // the node runs a function the same way, whether it only reads or not
    unpiped(reading(call as unknown as Call.View<A, E>, { from: account }));
};
