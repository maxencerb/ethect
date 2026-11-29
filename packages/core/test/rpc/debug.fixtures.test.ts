import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { RpcError, Transport } from "../../src/index.ts";
import { Debug, type StructLog } from "../../src/rpc.ts";
import { word } from "../harness/contract.ts";
import * as Fixtures from "../harness/fixtures.ts";

const exchanges = Fixtures.exchanges("debug_");
const definitions = Fixtures.definitions(Debug);

/** The exchange recorded in `name`, a `<method>/<file>`. */
const recorded = (name: string) => exchanges.find((exchange) => exchange.name === name)!;

/**
 * A node that knows one exchange: it answers the recorded request with the
 * recorded response, and fails the test that sends it anything else.
 */
const replaying = ({ request, response }: Fixtures.Exchange) =>
  Layer.succeed(Transport.Transport)({
    request: (method, params) => {
      assert.deepStrictEqual(
        { method, params },
        { method: request.method, params: request.params },
      );
      return response.error === undefined
        ? Effect.succeed(response.result)
        : Effect.fail(RpcError.fromWire(response.error as never));
    },
  });

/** The struct logs of every transaction traced in a block. */
const structLogs = (
  entries: ReadonlyArray<{ readonly result: StructLog.Trace } | { readonly error: string }>,
) => entries.map((entry) => ("result" in entry ? entry.result.structLogs : []));

// What geth-style clients really exchange, recorded by the execution-apis
// suite: a call to our definition must send the recorded request, and read
// the recorded response.
describe("debug: recorded exchanges", () => {
  it.effect.each(exchanges)("$name", (exchange) =>
    Effect.gen(function* () {
      const { request, response } = exchange;
      const variant = Fixtures.variantFor(definitions.get(request.method)!, request.params);
      // a request made to be refused need not be expressible
      if (variant === undefined) return assert.isDefined(response.error, "params not accepted");
      const args = yield* Schema.decodeUnknownEffect(
        variant.params as Schema.Codec<ReadonlyArray<unknown>>,
      )(request.params);
      const answer = variant(...args).pipe(Effect.provide(replaying(exchange)));
      if (response.error === undefined) return yield* answer;
      assert.strictEqual((yield* Effect.flip(answer))._tag, "RpcError");
    }),
  );
});

describe("debug: recorded traces", () => {
  it.effect("reads the struct logs of a transaction", () =>
    Effect.gen(function* () {
      const trace = yield* Debug.traceTransaction(
        "0xc1d605c6612a5fe84dc95810030bfe5b1d327652b381bc695e28f50d13b2b09e",
      ).pipe(Effect.provide(replaying(recorded("debug_traceTransaction/trace-contract-call.io"))));
      assert.strictEqual(trace.gas, 66259);
      assert.isFalse(trace.failed);
      assert.match(trace.returnValue, /^0x6000438152/);
      assert.strictEqual(trace.structLogs.length, 9);
      assert.deepStrictEqual(trace.structLogs[2], {
        pc: 3,
        op: "SUB",
        gas: 23639,
        gasCost: 3,
        depth: 1,
        stack: [0xdn, 0x3cn],
      });
    }),
  );

  it.effect("fails with the node's error for a transaction it does not know", () =>
    Effect.gen(function* () {
      const error = yield* Debug.traceTransaction(
        "0x0000000000000000000000000000000000000000000000000000000000000001",
      ).pipe(
        Effect.provide(replaying(recorded("debug_traceTransaction/trace-unknown-tx.io"))),
        Effect.flip,
      );
      assert.strictEqual(error._tag === "RpcError" && error.message, "transaction not found");
    }),
  );

  it.effect("reads the memory and the storage of the struct logs of a block", () =>
    Effect.gen(function* () {
      const withMemory = yield* Debug.traceBlockByNumber(1n, {
        disableStack: false,
        disableStorage: false,
        enableMemory: true,
        enableReturnData: true,
      }).pipe(
        Effect.provide(
          replaying(recorded("debug_traceBlockByNumber/trace-block-memory-encoding.io")),
        ),
      );
      assert.deepStrictEqual(
        structLogs(withMemory).map((logs) => logs.length),
        [9, 9, 9, 171],
      );
      assert.deepStrictEqual(structLogs(withMemory)[0]![8], {
        pc: 12,
        op: "RETURN",
        gas: 23609,
        gasCost: 0,
        depth: 1,
        stack: [0x2fn, 0n],
        memory: [
          "0x6000438152602001468152602001418152602001488152602001448152602001",
          "0x3281526020013481526020016000f30000000000000000000000000000000000",
        ],
      });

      const withStorage = yield* Debug.traceBlockByNumber(2n, {
        disableStack: false,
        disableStorage: false,
        enableMemory: false,
        enableReturnData: true,
      }).pipe(
        Effect.provide(
          replaying(recorded("debug_traceBlockByNumber/trace-block-storage-encoding.io")),
        ),
      );
      assert.strictEqual(withStorage.length, 59);
      const sstore = structLogs(withStorage)[2]![16]!;
      assert.strictEqual(sstore.op, "SSTORE");
      assert.deepStrictEqual(sstore.storage, {
        [word(0)]: word(1),
        "0xf4da19d6c17928e683661a52829cf391d3dc26d581152b81ce595a1207944f09": word(0),
      });
    }),
  );

  it.effect("reads the traces of a block asked for by hash", () =>
    Effect.gen(function* () {
      const exchange = recorded("debug_traceBlockByHash/trace-block-with-transactions.io");
      const entries = yield* Debug.traceBlockByHash(
        "0x2e57cfd78259d9ec918c3c64b2a44c605bca12c426a49aefd052018cf176224a",
      ).pipe(Effect.provide(replaying(exchange)));
      assert.deepStrictEqual(
        entries.map((entry) => entry.txHash),
        (exchange.response.result as ReadonlyArray<{ txHash: string }>).map(
          (entry) => entry.txHash,
        ),
      );
      assert.deepStrictEqual(
        structLogs(entries).map((logs) => logs.length),
        [9, 9, 9, 171],
      );
    }),
  );
});
