/**
 * The ABI groups again, with Effect's Schema JIT compiler enabled before any
 * schema is used: what a program that opts in would see. Compare the ratios to
 * viem with those of `abi.bench.ts`.
 *
 *   cd packages/bench && vpx src/speed/abi-jit.bench.ts
 */
import "effect/schema/SchemaJITCompiler/enable";

const { runAbi } = await import("./fixtures/abiGroups.ts");
await runAbi("abi-jit");
