/**
 * Handing a signed operation to the bundler. As for a transaction, no answer is not a refusal:
 * the same bytes are given again, and an operation is never signed twice on a guess.
 */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { getUserOperationByHash, sendUserOperation } from "../../rpc/namespaces/BundlerRpc.ts";
import { again, unanswered } from "../../signer/local/deliver.ts";
import type * as Transport from "../../transport/service.ts";
import { Bundler, ask } from "../bundler/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { UserOperation } from "../UserOperation.ts";
import { asked } from "./asked.ts";
import { hash } from "./hash.ts";
import type { UserOperationRefused } from "./refused.ts";
import { signed } from "./wire.ts";

const isKnown = ({ cause }: UserOperationRefused) => /already known/i.test(cause?.message ?? "");

/** What an operation is refused with once it ran: its nonce is used, and its account is there. */
const isSpent = ({ reason, code }: UserOperationRefused) => reason === "Nonce" || code === "AA10";

export const sent = <R = never>(
  entryPoint: EntryPoint,
  operation: UserOperation,
  held: Effect.Effect<bigint | undefined, never, R> = Effect.succeed(undefined),
): Effect.Effect<Hash.Hash, UserOperationRefused | AbiError | Transport.Error, Bundler | R> =>
  Effect.gen(function* () {
    const { chainId } = yield* Bundler;
    const on = { entryPoint, chainId };
    const id = yield* hash(operation, on);
    const wire = yield* signed(operation, entryPoint);
    let lost = false;
    return yield* asked(
      Effect.tapError(sendUserOperation(wire, entryPoint.address), (error) =>
        Effect.sync(() => {
          lost ||= error._tag !== "RpcError";
        }),
      ),
      operation,
      on,
      held,
    ).pipe(
      Effect.retry({
        while: (error) => error._tag === "TransportError" && unanswered(error),
        schedule: again,
      }),
      Effect.as(id),
      Effect.catchTag("UserOperationRefused", (refusal) => {
        if (isKnown(refusal)) return Effect.succeed(id);
        if (!isSpent(refusal)) return Effect.fail(refusal);
        // An answer was lost: this very operation may be the one that ran. Who waits for it
        // finds out, and it is not signed again under another nonce.
        if (lost) return Effect.succeed(id);
        // A transport that tries twice on its own does not say so: the bundler is asked.
        return ask(getUserOperationByHash(id)).pipe(
          Effect.catch(() => Effect.succeed(null)),
          Effect.flatMap((found) => (found === null ? Effect.fail(refusal) : Effect.succeed(id))),
        );
      }),
    );
  });

/**
 * Hands a signed operation to the bundler, and gives its hash: it is on its way to a block. It
 * fails with `UserOperation.Refused` when the bundler does not take it.
 *
 * With no answer, the same bytes are sent again for two minutes: "already known" is then a
 * success.
 *
 * ```text
 * service   Bundler
 * RPC       to the bundler: eth_sendUserOperation. eth_getUserOperationByHash when it says the
 *           nonce is used, since that may be by this very operation
 * ```
 */
export const send = (
  entryPoint: EntryPoint,
  operation: UserOperation,
): Effect.Effect<Hash.Hash, UserOperationRefused | AbiError | Transport.Error, Bundler> =>
  sent(entryPoint, operation);
