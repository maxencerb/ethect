import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { everyTransport } from "../harness/anvil.ts";
import * as Contract from "../harness/contract.ts";

everyTransport("calls", (it) => {
  it.effect("returns decoded results", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Eth.chainId(), 31337);
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
    }),
  );

  it.effect("runs concurrent calls on one connection", () =>
    Effect.gen(function* () {
      const ids = yield* Effect.all(
        Array.from({ length: 50 }, () => Eth.chainId()),
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(ids, Array(50).fill(31337));
    }),
  );
});

everyTransport("errors", (it) => {
  it.effect("a revert fails with its data", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      // the test contract reverts when called without calldata
      const error = yield* Effect.flip(Eth.call({ to: contract }, "latest"));
      assert.strictEqual(error._tag, "RpcError");
      assert.deepStrictEqual(error._tag === "RpcError" && error.reason, {
        _tag: "ExecutionReverted",
        data: Contract.revertData,
      });
      const caught = yield* Eth.call({ to: contract }, "latest").pipe(
        Effect.catchReason("RpcError", "ExecutionReverted", (reason) =>
          Effect.succeed(reason.data),
        ),
      );
      assert.strictEqual(caught, Contract.revertData);
    }),
  );

  it.effect("an unknown method and bad params fail with their standard reason", () =>
    Effect.gen(function* () {
      const transport = yield* Transport.Transport;
      const reason = (method: string, params: ReadonlyArray<unknown>) =>
        Effect.flip(transport.request(method, params)).pipe(
          Effect.map((error) => error._tag === "RpcError" && error.reason._tag),
        );
      assert.strictEqual(yield* reason("eth_noSuchMethod", []), "MethodNotFound");
      assert.strictEqual(yield* reason("eth_getBalance", ["not an address"]), "InvalidParams");
    }),
  );

  it.effect("a call interrupted before its answer leaves the connection usable", () =>
    Effect.gen(function* () {
      yield* Eth.blockNumber().pipe(Effect.timeoutOption(0));
      assert.strictEqual(yield* Eth.chainId(), 31337);
    }),
  );
});
