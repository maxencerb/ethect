/**
 * ABI encoding and decoding, calldata, results, event logs and reverts: ethect
 * next to viem and ox, with `ethect (proposed)` where a fix was estimated
 * (see `fixtures/proposed.ts`).
 *
 *   cd packages/bench && vpx src/speed/abi.bench.ts
 *
 * Groups whose name says `×N` time N operations per sample.
 */
import { runAbi } from "./fixtures/abiGroups.ts";

await runAbi("abi");
