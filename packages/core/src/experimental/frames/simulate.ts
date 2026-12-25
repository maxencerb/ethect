/**
 * Running the frames of a transaction with no transaction. No client estimates a frame, nor
 * takes one in `eth_simulateV1`: what a frame calls goes there as a call.
 *
 * ```text
 * limits   eth_simulateV1, one block a frame: [the call of the frame, a call that burns 500,000]
 *          a call answers with all it used, and a block with the larger of the two kinds. With
 *          something burned, the larger is the execution: what is left of the call is its state
 * check    eth_simulateV1, the same calls, each with no more gas than its limits. State that a call
 *          adds and takes back in one go, as an approval it uses whole, is needed and is not in
 *          what it used: the call fails here, and has a larger limit of state
 * reason   eth_simulateV1 on the block before the one of a transaction: its frames in one block,
 *          up to the one that failed, which answers with its revert data
 * ```
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { larger } from "../../internal/bigint.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Reverted } from "../../signer/Estimate.ts";
import { usedBy } from "../../signer/local/gas.ts";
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
/**
 * More than most calls add in state, and little enough for 61 of them: a node caps a simulation.
 */
const BURNED = 500_000n;
const burn: TransactionRequest.TransactionRequest = { from: BURNER, to: BURNER, gas: BURNED };
const burning = { stateOverrides: { [BURNER]: { code: "0xfe" } } } as const;

/**
 * What a frame needs, from what it used: half as much again. A refund lowers what is used below
 * what had to be there, and a call passes on 63/64 of what it has at most.
 */
const enough = (used: bigint): bigint => (used * 3n) / 2n;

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

/** The least a limit of state is raised to: two new slots, and a little more. */
const RAISED = 200_000n;
/** How many times the limits are tried. The last one is past what a transaction may use. */
const TRIES = 12;

/** A call that has its limits, and what it holds at once of the execution. */
interface Measured {
  readonly gas: Gas;
  readonly peak: bigint;
}

/**
 * What a call holds at once of the execution. A node says it of the call, with the state that
 * stays. A call passes on 63/64 of what it has, so a little more has to be there.
 */
const peakOf = (used: bigint, max: bigint | undefined, { state }: Gas): bigint => {
  const held = larger((max ?? (used * 5n) / 4n) - (state * 2n) / 3n, 0n);
  return held + held / 32n;
};

const unsupported = (why: string, tag: "Gas" | "Atomic" = "Gas") =>
  new TxUnsupported({
    reason: { _tag: tag },
    message: `The limits of a frame are measured with eth_simulateV1: ${why}. Set the gas of each call`,
  });

/** Runs calls one block each, so that each sees the ones before it and has a block to itself. */
const simulated = (
  blocks: ReadonlyArray<ReadonlyArray<TransactionRequest.TransactionRequest>>,
  overrides: object = {},
) =>
  ask(
    simulateV1({
      blockStateCalls: blocks.map((calls, index) => ({ ...(index === 0 && overrides), calls })),
    }),
  );

/**
 * The limits, tried: the first call that fails with them, and did not without, has too little
 * state. A check the node refuses to make changes nothing.
 */
const tried = Effect.fnUntraced(function* (
  requests: ReadonlyArray<TransactionRequest.TransactionRequest>,
  measured: ReadonlyArray<Measured | undefined>,
) {
  const all = [...measured];
  for (let left = TRIES; left > 0; left -= 1) {
    const blocks = yield* simulated(
      requests.map((request, index) => {
        const { gas, peak } = all[index] ?? {};
        return [{ ...request, ...(gas && { gas: peak! + gas.state }) }];
      }),
    ).pipe(Effect.orElseSucceed(() => []));
    const short = blocks.findIndex(({ calls: [call] }) => call?.status === "failure");
    const found = all[short];
    if (found === undefined) return all;
    const state = larger(found.gas.state * 2n, RAISED);
    all[short] = { ...found, gas: { ...found.gas, state } };
  }
  return yield* unsupported("a call fails with any limit of what it adds to the state");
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
    const run = frames.flatMap((frame, place) =>
      place > asked || frame.mode === "verify" ? [] : [{ frame, place }],
    );
    const requests = run.map(({ frame }) => request(sender, frame));
    const blocks =
      run.length === 0
        ? []
        : yield* simulated(
            requests.map((call) => [call, burn]),
            burning,
          ).pipe(
            Effect.mapError((error) =>
              unserved(error)
                ? unsupported(`the node does not serve it (${error.message})`)
                : error,
            ),
          );
    const measured = yield* Effect.forEach(
      run,
      Effect.fnUntraced(function* ({ frame, place }, index) {
        if (frame.gas !== undefined) return undefined;
        const block = blocks[index];
        const [call, burned] = block?.calls ?? [];
        if (block === undefined || call === undefined) {
          return yield* unsupported("the node did not answer for each call");
        }
        const used = yield* usedBy(block, call, place);
        // a node out of gas for the simulation gives the last calls what is left, and says nothing
        if (burned?.gasUsed !== BURNED) {
          return yield* unsupported(
            "the node has too little gas for so many calls at once",
            run.length > 1 ? "Atomic" : "Gas",
          );
        }
        const gas = split(used, block.gasUsed);
        return { gas, peak: peakOf(used, call.maxUsedGas, gas) };
      }),
    );
    const enoughs = run.length === 0 ? [] : yield* tried(requests, measured);
    const found = new Map(run.map(({ place }, index) => [place, enoughs[index]?.gas]));
    return yield* Effect.forEach(frames, (frame, place) => {
      const gas = frame.gas ?? found.get(place);
      return gas === undefined
        ? Effect.fail(unsupported("a frame that verifies is not run"))
        : Effect.succeed(gas);
    });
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
      return last === undefined ? Effect.succeed(0n) : usedBy(answered!, last, 0);
    }),
    Effect.as(undefined),
    // one that met an invalid opcode reverted with nothing, not even with no data
    Effect.catchTag("EstimateReverted", ({ data = "0x", cause }) =>
      Effect.succeed(cause === undefined ? data : undefined),
    ),
    Effect.catch(() => Effect.succeed(undefined)),
  );
};
