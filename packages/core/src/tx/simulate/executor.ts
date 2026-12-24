/**
 * The `"override"` way: one `eth_call` that the sender makes to itself, with
 * the code of `contracts/Executor.sol` placed at its address for the length of
 * that call. The executor runs the calls in order, as the sender.
 *
 * The sender's own code is gone for that call: a call that reaches back to a
 * sender that is a contract, or an account that delegates (EIP-7702), reaches
 * the executor. Unless this way is named, it runs the calls of a sender
 * without code only.
 */
import { Effect } from "effect";
import type * as Call from "../../call/Call.ts";
import { ask } from "../../internal/ask.ts";
import { runtime } from "../../internal/bytecode/Executor.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Answer, NotServed, type Simulated } from "./outcome.ts";
import { pack, type Packed, unpack } from "./pack.ts";

/**
 * The state the calls run on: what was asked for, with the executor as the
 * code of the sender. Whatever else was put on the sender (a balance, storage)
 * stays.
 */
export const withExecutor = (
  sender: Address.Address,
  stateOverride: StateOverride.StateOverride = {},
): StateOverride.StateOverride => ({
  ...stateOverride,
  [sender]: { ...stateOverride[sender], code: runtime },
});

/**
 * Whether a node refused the request for the state override it carries. One
 * that takes no third param says the params are invalid, as Rootstock does.
 */
const refused = (error: Error): boolean =>
  unserved(error) || (error._tag === "RpcError" && error.reason._tag === "InvalidParams");

/** Whether the executor runs these calls. It creates no contract: every call needs a target. */
export const runs = (calls: ReadonlyArray<Call.Encoded>): calls is ReadonlyArray<Packed> =>
  calls.every((encoded) => encoded.to !== undefined);

/** What is said of calls the executor does not run. */
export const declined = () =>
  new NotServed({
    why: "a call creates a contract, which the executor placed on the sender does not do",
    lasting: false,
  });

/** Runs the calls with the executor, when it {@link runs} them. */
export const run: (simulated: Simulated) => Effect.Effect<Answer, NotServed | Error, Transport> =
  Effect.fnUntraced(function* ({ from, calls, block, stateOverride, authorizationList }) {
    if (!runs(calls)) return yield* declined();
    const request = {
      from,
      to: from,
      data: pack(calls),
      ...(authorizationList && { authorizationList }),
    };
    // the answer is read digit by digit below (`unpack`): its hex is checked in full first
    const answer = yield* ask(call(request, block, withExecutor(from, stateOverride))).pipe(
      Hex.withCheck("strict"),
      Effect.catchIf(refused, (error) =>
        Effect.fail(
          new NotServed({
            why: `the node refused a state override (${error.message})`,
            lasting: true,
          }),
        ),
      ),
    );
    const outcomes = unpack(answer, calls.length);
    if (outcomes === undefined) {
      return yield* new NotServed({
        why: "the node ignored the state override: the executor did not run on the sender",
        lasting: true,
      });
    }
    return { outcomes, gas: undefined };
  });
