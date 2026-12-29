import { Effect, Schedule } from "effect";
import { Transport, Tx } from "@ethect/core";
import type { send } from "./send.ts";

/** Waits for its block, however long. A node that is silent is asked again. */
export const follow = Effect.fnUntraced(function* (
  { pending, chainId }: Effect.Success<typeof send>,
  onSilence: Effect.Effect<void>,
) {
  const [receipt] = yield* Tx.wait(pending).pipe(
    Effect.tapErrorTag(["TransportError", "RpcError"], () => onSilence),
    Effect.retry({
      while: ({ _tag }) => _tag === "TransportError" || _tag === "RpcError",
      schedule: Schedule.spaced("3 seconds"),
    }),
    Transport.on(chainId),
  );
  return receipt!;
});
