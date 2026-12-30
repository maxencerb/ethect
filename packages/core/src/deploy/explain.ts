/** The factory of deterministic deployments, and why a call to it reverted: it never says. */
import { Effect } from "effect";
import * as Abi from "../abi/Abi.ts";
import * as Err from "../contract/Err.ts";
import { type Explain, type Found, type Hidden, Why } from "../contract/internal/error.ts";
import { ask } from "../internal/ask.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call as ethCall, simulateV1 } from "../rpc/namespaces/eth/execution.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import type * as Transport from "../transport/service.ts";
import { transaction } from "../tx/simulate/outcome.ts";
import { outcome } from "../tx/simulate/simulateV1.ts";

/**
 * The factory of deterministic deployments, `0x4e59b44847b379578588920ca78fbf26c0b4956c`. It is a
 * contract of a few bytes that runs CREATE2 with the salt and the init code it is given, and
 * EIP-7997 asks every chain to have it. A chain that does not have it runs a call to it as a call
 * to an empty address: it succeeds, deploys nothing, and keeps the ether sent with it.
 * `Tx.simulate` fails there, before anything is sent, and `Deploy.find` tells.
 */
export const factory = "0x4e59b44847b379578588920ca78fbf26c0b4956c" as Address.Address;

/** How many characters of the factory's calldata are not init code: `0x` and the salt. */
const SALTED = 66;

/** Where the factory puts the contract of its calldata, a salt then an init code. */
export const addressOf = (data: Hex.Hex): Effect.Effect<Address.Address> =>
  Hash.keccak256Hex(`0x${data.slice(SALTED)}`).pipe(
    Effect.flatMap((initCodeHash) =>
      Address.fromCreate2({
        from: factory,
        salt: data.slice(0, SALTED) as Hex.Hex,
        initCodeHash,
      }),
    ),
    // hex of the right size: an encoded deployment is nothing else
    Effect.orDie,
  );

/** Nothing is known of why. */
const silent: Found = {};

/**
 * The factory, but for one thing: when the constructor reverts, it reverts with the same data. Run
 * in its place, it says why. The bytes are those any EVM since CREATE2 runs, with no PUSH0.
 */
const TELLING = ("0x" +
  "60203603" + //     size = calldatasize - 32
  "806020600037" + // calldatacopy(0, 32, size): the init code
  "600035" + //       salt = calldataload(0)
  "90600034f5" + //   at = create2(callvalue, 0, size, salt)
  "80602057" + //     if (at != 0) goto done
  "3d600060003e" + // returndatacopy(0, 0, returndatasize)
  "3d6000fd" + //     revert(0, returndatasize)
  "5b600052" + //     done: mstore(0, at)
  "6014600cf3") as Hex.Hex; // return(12, 20): the address, with no padding

/** How the last of `calls` fails, run in order on a state. Nothing when it succeeds. */
const failureOf = (
  calls: ReadonlyArray<TransactionRequest.TransactionRequest>,
  { block, blockOverride }: Pick<Hidden, "block" | "blockOverride">,
  state: StateOverride.StateOverride | undefined,
): Effect.Effect<Found, Transport.Error, Transport.Transport> =>
  calls.length === 1
    ? // params are positional: a state override comes before that of the block
      ask(ethCall(calls[0]!, block, state ?? (blockOverride && {}), blockOverride)).pipe(
        Effect.as(silent),
        Effect.catchTag("RpcError", (cause) =>
          Effect.succeed<Found>(
            cause.reason._tag === "ExecutionReverted"
              ? { data: cause.reason.data ?? "0x" }
              : { cause },
          ),
        ),
      )
    : Effect.map(
        ask(
          simulateV1(
            {
              blockStateCalls: [
                {
                  ...(blockOverride && { blockOverrides: blockOverride }),
                  ...(state && { stateOverrides: state }),
                  calls,
                },
              ],
            },
            block,
          ),
        ),
        (blocks) => {
          const last = blocks.at(-1)?.calls.at(-1);
          return last && last.status !== "success" ? outcome(last) : silent;
        },
      );

/**
 * Why the factory reverted, which it never says: it reverts with no data.
 *
 * ```text
 * eth_getCode(address)                  there is code: the deployment was already made
 * otherwise, the same call once more,   eth_call, or eth_simulateV1 after the calls before it.
 *   the factory's code overridden by    The sender, the factory and the address of the contract
 *   one that passes the reason on       are those of the deployment
 *     it reverts with data              the revert data of the constructor
 *     it reverts with none              the init code alone, from the factory: what the node says
 *                                       of one that fails and does not revert, a contract too
 *                                       large for example. What it reverts with is not taken, as
 *                                       it runs at another address
 *     it does not, or is refused        not known
 *
 * A mined one: eth_getCode in its own block. Then the same call once more, before its block and
 * after it, as every transaction that reverted is run again.
 * ```
 */
const explain: Explain = Effect.fnUntraced(
  function* ({ from, call, before, mined, stateOverride, ...on }) {
    if (call.to !== factory || call.data.length <= SALTED) return silent;
    const at = yield* addressOf(call.data);
    // hex as it was given: the same bytes may be there in another case
    const data = call.data.toLowerCase();
    const again = before.some((each) => each.to === factory && each.data.toLowerCase() === data);
    if (again || (yield* ask(getCode(at, mined?.number ?? on.block))) !== "0x") {
      return { reason: new AlreadyDeployed({ at }) };
    }
    const sent = before.map((each) => transaction(from, each));
    const own = stateOverride?.[factory];
    const telling = { ...stateOverride, [factory]: { ...own, code: TELLING } };
    const told: Found = yield* mined === undefined
      ? Effect.map(failureOf([...sent, transaction(from, call)], on, telling), ({ data }) => ({
          data,
        }))
      : mined.again(telling);
    if (told.data !== "0x") return told;
    const { value } = call;
    const creation = { to: undefined, data: `0x${call.data.slice(SALTED)}`, value } as const;
    // the factory pays for it with what it was sent, which it does not have here
    const { cause } = yield* failureOf(
      [...sent, transaction(factory, creation)],
      on,
      value > (own?.balance ?? 0n)
        ? { ...stateOverride, [factory]: { ...own, balance: value } }
        : stateOverride,
    );
    return { ...told, ...(cause && { cause }) };
  },
  // a node that cannot say leaves the reason unknown: the revert is what matters
  Effect.catch(() => Effect.succeed(silent)),
);

/**
 * A deterministic deployment reverted since its contract is there: the same bytecode, the same
 * arguments and the same salt were deployed before, by anyone. `at` is its address.
 *
 * The factory does not say so, it reverts with no data: the node is asked for the code there.
 */
export class AlreadyDeployed extends (Object.assign(
  Err.make("AlreadyDeployed", { at: Abi.address }),
  { [Why]: explain },
) as Err.Class<"AlreadyDeployed", { readonly at: Address.Address }>) {
  override get message(): string {
    return `The contract is already at ${this.at}, deployed with the same bytecode, arguments and salt. Use it there, or change the salt to deploy another one`;
  }
}
