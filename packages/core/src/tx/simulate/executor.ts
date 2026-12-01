/**
 * The `"override"` way: one `eth_call` that the sender makes to itself, with
 * the code of `contracts/Executor.sol` placed at its address for the length of
 * that call. The executor runs the calls in order, as the sender.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { runtime } from "../../internal/bytecode/Executor.ts";
import type * as Address from "../../primitives/Address.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import { unserved } from "../../signer/local/unserved.ts";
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

/** Runs the calls with the executor. It does not create contracts: every call needs a target. */
export const run = ({
  from,
  calls,
  block,
  stateOverride,
}: Simulated): Effect.Effect<Answer, NotServed | Error, Transport> =>
  Effect.gen(function* () {
    if (!calls.every((packed): packed is Packed => packed.to !== undefined)) {
      return yield* new NotServed({
        why: "a call creates a contract, which the executor placed on the sender does not do",
        lasting: false,
      });
    }
    const request = { from, to: from, data: pack(calls) };
    const answer = yield* ask(call(request, block, withExecutor(from, stateOverride))).pipe(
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
