/** The options of a trace select the tracer, and with it the type of the result. */
import type { CodecError, RpcError, Transport, TransportError } from "@ethect/core";
import { type CallFrame, Debug, type Prestate, type StructLog } from "@ethect/core/rpc";
import type { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

type Failure = RpcError.RpcError | TransportError.TransportError | CodecError.CodecError;
type Call<A> = Effect.Effect<A, Failure, Transport.Transport>;

const hash = `0x${"00".repeat(32)}` as const;

const structLogs = Debug.traceTransaction(hash);
const limited = Debug.traceTransaction(hash, { limit: 10 });
const calls = Debug.traceTransaction(hash, { tracer: "callTracer" });
const top = Debug.traceTransaction(hash, {
  tracer: "callTracer",
  tracerConfig: { onlyTopCall: true },
});
const before = Debug.traceTransaction(hash, { tracer: "prestateTracer" });
const diff = Debug.traceTransaction(hash, {
  tracer: "prestateTracer",
  tracerConfig: { diffMode: true },
});
const selectors = Debug.traceTransaction(hash, { tracer: "4byteTracer" });
const custom = Debug.traceTransaction(hash, { tracer: "{ result: () => 1 }" });

expectType<Same<typeof structLogs, Call<StructLog.Trace>>>();
expectType<Same<typeof limited, Call<StructLog.Trace>>>();
expectType<Same<typeof calls, Call<CallFrame.CallFrame>>>();
expectType<Same<typeof top, Call<CallFrame.CallFrame>>>();
expectType<Same<typeof before, Call<Prestate.Prestate>>>();
expectType<Same<typeof diff, Call<Prestate.Diff>>>();
expectType<Same<typeof selectors, Call<{ readonly [selector: string]: number }>>>();
expectType<Same<typeof custom, Call<unknown>>>();

// a block is traced transaction by transaction
const block = Debug.traceBlockByNumber(1n, { tracer: "callTracer" });
type Traced = typeof block extends Call<ReadonlyArray<infer Entry>> ? Entry : never;
expectType<Same<Extract<Traced, { readonly result: unknown }>["result"], CallFrame.CallFrame>>();
