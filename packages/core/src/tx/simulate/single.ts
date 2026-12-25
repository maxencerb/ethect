/** One call needs no way of running several: it is a plain `eth_call` from the sender. */
import { Effect } from "effect";
import type * as Call from "../../call/Call.ts";
import { ask } from "../../internal/ask.ts";
import { failureOf } from "../../internal/halts.ts";
import { call as ethCall } from "../../rpc/namespaces/eth/execution.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Answer, type Outcome, type Simulated, transaction } from "./outcome.ts";

/** Runs one call. That it failed is what the call did, and no failure of the request. */
export const run = (
  call: Call.Encoded,
  { from, block, stateOverride, blockOverride, authorizationList }: Omit<Simulated, "calls">,
): Effect.Effect<Answer, Error, Transport> =>
  ask(
    ethCall(
      transaction(from, call, authorizationList),
      block,
      // params are positional: a state override comes before that of the block
      blockOverride === undefined ? stateOverride : (stateOverride ?? {}),
      blockOverride,
    ),
  ).pipe(
    Effect.map((data): Outcome => ({ success: true, data })),
    Effect.catchTag("RpcError", (error) => {
      const failure = failureOf(error);
      return failure === undefined
        ? Effect.fail(error)
        : Effect.succeed<Outcome>({ success: false, ...failure, data: failure.data ?? "0x" });
    }),
    Effect.map((outcome) => ({ outcomes: [outcome], gas: undefined })),
  );
