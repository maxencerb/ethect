/**
 * Running the frames of a transaction with no transaction. No client estimates a frame, nor
 * takes one in `eth_simulateV1`: what a frame calls goes there as a call.
 *
 * ```text
 * limits   eth_simulateV1, one block a frame: [the call of the frame, a call that burns 500,000]
 *          a call answers with all it used, and a block with the larger of the two kinds. With
 *          something burned, the larger is the execution: what is left of the call is its state
 * reason   eth_simulateV1 on the block before the one of a transaction: its frames in one block,
 *          up to the one that failed, which answers with its revert data
 * ```
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Reverted } from "../../signer/Estimate.ts";
import { enough, usedBy } from "../../signer/local/gas.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type { Draft, Gas } from "../Frame.ts";
import { ENTRY_POINT, MAX_EXECUTION_GAS } from "./protocol.ts";

/** The call a frame makes. */
const request = (
  sender: Address.Address,
  { mode, target = sender, data, value }: Omit<Draft, "gas">,
): TransactionRequest.TransactionRequest => ({
  from: mode === "sender" ? sender : ENTRY_POINT,
  to: target,
  data,
  value,
});

/** An address given code that fails at once, and so uses every gas it is given. */
const BURNER = `0x${"fe".repeat(20)}` as Address.Address;
/** More than most calls add in state, and little enough for 61 of them: a node caps a simulation. */
const BURNED = 500_000n;
const burn: TransactionRequest.TransactionRequest = { from: BURNER, to: BURNER, gas: BURNED };
const burning = { stateOverrides: { [BURNER]: { code: "0xfe" } } } as const;

const larger = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * What a call needs of each kind, from all it used and what the block with the burn says.
 *
 * A call that adds more state than what was burned may be the larger of the two itself. Then the
 * numbers read both ways, and each limit is the larger of the two readings: too much is not
 * paid, and too little fails the frame. A reading that no transaction can execute is none.
 */
const split = (total: bigint, block: bigint): Gas => {
  const read = (execution: bigint): Gas => ({
    execution: enough(execution),
    state: enough(larger(total - execution, 0n)),
  });
  const execution = block - BURNED;
  const one = read(execution);
  if (total - execution < BURNED) return one;
  const other = read(total - block);
  if (one.execution > MAX_EXECUTION_GAS) return other;
  return {
    execution: larger(one.execution, other.execution),
    state: larger(one.state, other.state),
  };
};

const unsupported = (why: string) =>
  new TxUnsupported({
    reason: "gas",
    message: `The limits of a frame are measured with eth_simulateV1: ${why}. Set the gas of each call`,
  });

/**
 * The limits of each frame, in order: those it has, or what it used with room to spare. A frame
 * that verifies changes nothing, and is not run. One that fails is a failure when its limits
 * were to be measured. Nothing is asked when every limit is there.
 */
export const limits: (
  sender: Address.Address,
  frames: ReadonlyArray<Draft>,
) => Effect.Effect<ReadonlyArray<Gas>, Reverted | TxUnsupported | Error, Transport> =
  Effect.fnUntraced(function* (sender, frames) {
    const asked = frames.findLastIndex(({ gas }) => gas === undefined);
    const run = frames.slice(0, asked + 1).filter(({ mode }) => mode !== "verify");
    const blocks =
      run.length === 0
        ? []
        : yield* ask(
            simulateV1({
              blockStateCalls: run.map((frame, index) => ({
                ...(index === 0 && burning),
                calls: [request(sender, frame), burn],
              })),
            }),
          ).pipe(
            Effect.mapError((error) =>
              unserved(error)
                ? unsupported(`the node does not serve it (${error.message})`)
                : error,
            ),
          );
    return yield* Effect.forEach(
      frames,
      Effect.fnUntraced(function* (frame, index) {
        if (frame.gas !== undefined) return frame.gas;
        const block = blocks[run.indexOf(frame)];
        const [call, burned] = block?.calls ?? [];
        if (block === undefined || call === undefined) {
          return yield* unsupported("the node did not answer for each call");
        }
        const used = yield* usedBy(call, index);
        // a node out of gas for the simulation gives the last calls what is left, and says nothing
        if (burned?.gasUsed !== BURNED) {
          return yield* unsupported("the node has too little gas for so many calls at once");
        }
        return split(used, block.gasUsed);
      }),
    );
  });

/**
 * What the last of these frames reverts with, on top of a block. `undefined` when it does not
 * revert there, or when the node cannot say.
 */
export const reason = (
  sender: Address.Address,
  frames: ReadonlyArray<Draft>,
  block: bigint,
): Effect.Effect<Hex.Hex | undefined, never, Transport> => {
  const calls = frames
    .filter(({ mode }) => mode !== "verify")
    .map((frame) => request(sender, frame));
  return ask(simulateV1({ blockStateCalls: [{ calls }] }, block)).pipe(
    Effect.flatMap(([answered]) => {
      const last = answered?.calls[calls.length - 1];
      return last === undefined ? Effect.succeed(0n) : usedBy(last, 0);
    }),
    Effect.as(undefined),
    Effect.catchTag("EstimateReverted", ({ data = "0x" }) => Effect.succeed(data)),
    Effect.catch(() => Effect.succeed(undefined)),
  );
};
