/**
 * The values of the chain, as they are asked inside a call: beside the reads of
 * a group, so that they are of the block those reads ran at.
 *
 * ```text
 * the block number      Multicall3's getBlockNumber(). On ArbOS a contract sees the number of
 *                       an L1 block: there, ArbSys.arbBlockNumber()
 *                       At a block named by its number: that number, and nothing is asked
 * the hash of a block   the contract of EIP-2935, which holds the last 8,191, then blockhash,
 *                       which holds the last 256. On ArbOS, ArbSys.arbBlockHash in its place
 * every other value     its getter of Multicall3
 * ```
 */
import { Exit } from "effect";
import { selectorOf } from "../../contract/internal/signature.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Request } from "../Reader.ts";
import type { Outcome } from "./outcome.ts";

/** ArbSys: the precompile every ArbOS chain has, and no other chain. */
export const ARBSYS = "0x0000000000000000000000000000000000000064" as Address.Address;

/** `arbChainID()`: the id of the chain, where ArbSys is. */
export const ARB_CHAIN_ID = selectorOf("arbChainID()");

const ARB_BLOCK_NUMBER = selectorOf("arbBlockNumber()");
const ARB_BLOCK_HASH = selectorOf("arbBlockHash(uint256)");

/** The contract of EIP-2935: called with the number of one of the last 8,191 blocks, it returns its hash. */
const HISTORY = "0x0000f90827f1c53a10cb7a02335b175320002935" as Address.Address;

/** A number as a function takes and returns it: one word. */
const word = (value: bigint): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

/** How one read is asked inside a call. */
export interface Asked {
  /** The calls that carry it. None: nothing has to be asked. */
  readonly entries: ReadonlyArray<Request>;
  /** What their outcomes say. Nothing: the chain does not hold it, and the node is asked. */
  readonly answer: (outcomes: ReadonlyArray<Outcome | undefined>) => Outcome | undefined;
}

/** A read that is its own call. */
const itself = (request: Request): Asked => ({
  entries: [request],
  answer: ([outcome]) => outcome,
});

/**
 * The number of the block a read is at, when it is named by it. Under a block
 * override a contract may see another: there, it is asked.
 */
const numberOf = ({ block, blockOverride }: Request): bigint | undefined => {
  if (blockOverride !== undefined) return undefined;
  if (typeof block === "bigint") return block;
  return typeof block === "object" && "blockNumber" in block ? block.blockNumber : undefined;
};

/** A hash a contract gave: one word, and not the zero it gives for a block it does not hold. */
const hashIn = (outcome: Outcome | undefined): Outcome | undefined =>
  outcome !== undefined &&
  Exit.isSuccess(outcome) &&
  outcome.value.length === 66 &&
  BigInt(outcome.value) !== 0n
    ? outcome
    : undefined;

/** Whether the calls that carry a read depend on the chain being ArbOS. */
export const dependsOnArbos = (request: Request): boolean =>
  request.state?._tag === "blockHash" ||
  (request.state?._tag === "blockNumber" && numberOf(request) === undefined);

/**
 * How `request` is asked inside a call, on a chain that is ArbOS or is not.
 * The calls that carry it are like it: at its block, with its override when it
 * has one.
 */
export const askedOf = (request: Request, arbos: boolean): Asked => {
  const { state, ...call } = request;
  if (state?._tag === "blockNumber") {
    const number = numberOf(request);
    if (number !== undefined) return { entries: [], answer: () => Exit.succeed(word(number)) };
    return itself(arbos ? { ...request, to: ARBSYS, data: ARB_BLOCK_NUMBER } : request);
  }
  if (state?._tag === "blockHash") {
    const number = word(state.block);
    const kept: Request = { ...call, to: HISTORY, data: number };
    const recent = arbos
      ? { ...request, to: ARBSYS, data: Hex.concat(ARB_BLOCK_HASH, number) }
      : request;
    return {
      entries: [kept, recent],
      answer: ([history, last]) => hashIn(history) ?? hashIn(last),
    };
  }
  return itself(request);
};
