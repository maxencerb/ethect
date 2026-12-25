import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Eip1193, Hash, Hex, Transport } from "../../src/index.ts";
import {
  Anvil,
  type CallFrame,
  Debug,
  Eth,
  type Method,
  type Prestate,
  type StructLog,
  type Trace,
} from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Contract from "../harness/contract.ts";

const slot = Contract.word(0);

// The opcodes the test contract runs to store a word.
const storing = [
  "CALLDATASIZE PUSH1 JUMPI JUMPDEST PUSH0 CALLDATALOAD DUP1 PUSH0 SSTORE",
  "PUSH0 MSTORE PUSH32 PUSH1 PUSH0 LOG1 PUSH1 PUSH0 RETURN",
].flatMap((line) => line.split(" "));

// A JavaScript tracer collecting the name of every opcode executed.
const opcodes =
  "{ ops: [], step(log) { this.ops.push(log.op.toString()) }, fault() {}, result() { return this.ops } }";

// PUSH4 selector PUSH0 MSTORE, then offset, length and "nope", then REVERT:
// reverts with `Error("nope")`.
const reverting: Hex.Hex = `0x6308c379a05f52602060205260046040527f${Hex.fromUtf8("nope").slice(2).padEnd(64, "0")}6060526064601cfd`;

// CALLDATACOPY the calldata, CALL `to` with it, RETURNDATACOPY what it returned
// and RETURN it: forwards a call.
const forwarding = (to: Address.Address): Hex.Hex =>
  `0x365f5f375f5f365f5f73${to.slice(2)}5af13d5f5f3e3d5ff3`;

// NUMBER PUSH0 MSTORE PUSH1 32 PUSH0 RETURN: returns the block number.
const blockNumber: Hex.Hex = "0x435f5260205ff3";

/** Deploys the test contract and has it store 7: the transaction the tests trace. */
const stored = Effect.gen(function* () {
  const [from] = yield* Eth.accounts();
  const contract = yield* Contract.deploy(from!);
  const receipt = yield* Contract.store(from!, contract, 7);
  return { from: from!, contract, receipt, hash: receipt.transactionHash };
});

anvil("debug: raw data", (it) => {
  it.effect("reads a block and what it holds, encoded", () =>
    Effect.gen(function* () {
      const { hash, receipt } = yield* stored;
      const byHash = { blockHash: receipt.blockHash };

      const transaction = (yield* Debug.getRawTransaction(hash))!;
      assert.strictEqual(transaction, yield* Eth.getRawTransactionByHash(hash));
      assert.deepStrictEqual(yield* Debug.getRawTransactions("latest"), [transaction]);
      assert.isNull(yield* Debug.getRawTransaction(receipt.blockHash));

      const header = yield* Debug.getRawHeader(receipt.blockNumber);
      assert.strictEqual(Hash.keccak256(yield* Hex.toBytes(header)), receipt.blockHash);
      assert.strictEqual(yield* Debug.getRawHeader(byHash), header);

      const block = yield* Debug.getRawBlock("latest");
      assert.include(block, header.slice(2));
      assert.include(block, transaction.slice(2));
      assert.strictEqual(yield* Debug.getRawBlock(byHash), block);

      const receipts = yield* Debug.getRawReceipts(byHash);
      assert.strictEqual(receipts.length, 1);
      assert.match(receipts[0]!, /^0x02/);
      assert.include(receipts[0]!, Contract.topic.slice(2));
      assert.deepStrictEqual(yield* Debug.getRawReceipts(receipt.blockNumber), receipts);
    }),
  );

  it.effect("reads what anvil does not serve from a node that does", () =>
    Effect.gen(function* () {
      const { receipt } = yield* stored;
      const unserved = yield* Effect.flip(Debug.getBadBlocks());
      assert.strictEqual(unserved._tag === "RpcError" && unserved.reason._tag, "MethodNotFound");

      const bad = {
        block: (yield* Eth.getBlockByNumber("latest", true))!,
        hash: receipt.blockHash,
        rlp: yield* Debug.getRawBlock("latest"),
      };
      const node = MockProvider.make([
        MockProvider.handler(Debug.getBadBlocks, () => Effect.succeed([bad])),
        MockProvider.handler(Debug.getRawBlockAccessList, () => Effect.succeed("0xc0" as const)),
      ]);
      const run = Effect.provide(Eip1193.layer(node));
      assert.deepStrictEqual(yield* run(Debug.getBadBlocks()), [bad]);
      assert.strictEqual(yield* run(Debug.getRawBlockAccessList("latest")), "0xc0");
      assert.deepStrictEqual(node.requests, [
        { method: "debug_getBadBlocks", params: [] },
        { method: "debug_getRawBlockAccessList", params: ["latest"] },
      ]);
    }),
  );
});

anvil("debug: tracers", (it) => {
  it.effect("traces the calls of a transaction, with their logs", () =>
    Effect.gen(function* () {
      const { from, contract, receipt, hash } = yield* stored;
      const frame = yield* Debug.traceTransaction(hash, {
        tracer: "callTracer",
        tracerConfig: { withLog: true },
      });
      assert.strictEqual(frame.type, "CALL");
      assert.strictEqual(frame.from, from);
      assert.strictEqual(frame.to, contract);
      assert.strictEqual(frame.value, 0n);
      assert.strictEqual(frame.input, Contract.word(7));
      assert.strictEqual(frame.output, Contract.word(7));
      assert.strictEqual(frame.gasUsed, receipt.gasUsed);
      assert.isUndefined(frame.error);
      assert.isUndefined(frame.calls);
      assert.deepStrictEqual(frame.logs, [
        {
          address: contract,
          topics: [Contract.topic],
          data: Contract.word(7),
          position: 0,
          index: 0,
        },
      ]);

      const top = yield* Debug.traceTransaction(hash, {
        tracer: "callTracer",
        tracerConfig: { onlyTopCall: true },
        timeout: "5s",
        reexec: 128,
      });
      assert.isUndefined(top.logs);
      assert.strictEqual(top.output, frame.output);

      const creation = yield* Debug.traceTransaction(
        (yield* Eth.getBlockByNumber(1n, false))!.transactions[0]!,
        { tracer: "callTracer" },
      );
      assert.strictEqual(creation.type, "CREATE");
      assert.strictEqual(creation.to, contract);
      assert.strictEqual(creation.output, yield* Eth.getCode(contract));
    }),
  );

  it.effect("traces the calls a call makes, unless asked for the top one only", () =>
    Effect.gen(function* () {
      const [from, proxy] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const request = { from: from!, to: proxy!, data: Contract.word(7) };
      const stateOverrides = { [proxy!]: { code: forwarding(contract) } };

      const frame = yield* Debug.traceCall(request, "latest", {
        tracer: "callTracer",
        tracerConfig: { withLog: true },
        stateOverrides,
      });
      assert.strictEqual(frame.to, proxy);
      assert.strictEqual(frame.output, Contract.word(7));
      assert.isUndefined(frame.logs);
      assert.strictEqual(frame.calls!.length, 1);
      const [inner] = frame.calls!;
      assert.strictEqual(inner!.type, "CALL");
      assert.strictEqual(inner!.from, proxy);
      assert.strictEqual(inner!.to, contract);
      assert.strictEqual(inner!.input, Contract.word(7));
      assert.strictEqual(inner!.output, Contract.word(7));
      assert.strictEqual(inner!.logs![0]!.address, contract);
      assert.isUndefined(inner!.calls);

      const top = yield* Debug.traceCall(request, "latest", {
        tracer: "callTracer",
        tracerConfig: { onlyTopCall: true },
        stateOverrides,
      });
      assert.strictEqual(top.output, Contract.word(7));
      assert.isUndefined(top.calls);

      const trace = yield* Debug.traceCall(request, "latest", { stateOverrides });
      assert.deepStrictEqual([...new Set(trace.structLogs.map((log) => log.depth))], [1, 2]);
    }),
  );

  it.effect("traces a revert, with its reason when it has one", () =>
    Effect.gen(function* () {
      const [from, other] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const receipt = yield* Eth.sendTransactionSync({ from: from!, to: contract, gas: 100_000n });
      assert.strictEqual(receipt.status, "reverted");

      const frame = yield* Debug.traceTransaction(receipt.transactionHash, {
        tracer: "callTracer",
      });
      assert.strictEqual(frame.error, "execution reverted");
      assert.strictEqual(frame.output, Contract.revertData);
      assert.isUndefined(frame.revertReason);

      const logs = yield* Debug.traceTransaction(receipt.transactionHash);
      assert.isTrue(logs.failed);
      assert.strictEqual(logs.returnValue, Contract.revertData);

      const call = yield* Debug.traceCall({ from: from!, to: other! }, "latest", {
        tracer: "callTracer",
        stateOverrides: { [other!]: { code: reverting } },
      });
      assert.strictEqual(call.error, "execution reverted");
      assert.strictEqual(call.revertReason, "nope");
    }),
  );

  it.effect("reads the state a transaction ran on, and what it changed", () =>
    Effect.gen(function* () {
      const { from, contract, hash } = yield* stored;
      const code = yield* Eth.getCode(contract);

      const prestate = yield* Debug.traceTransaction(hash, { tracer: "prestateTracer" });
      assert.strictEqual(prestate[from]!.nonce, 1);
      assert.isTrue(prestate[from]!.balance! > 0n);
      assert.deepStrictEqual(prestate[contract], {
        balance: 0n,
        nonce: 1,
        code,
        storage: { [slot]: Contract.word(0) },
      });

      const bare = yield* Debug.traceTransaction(hash, {
        tracer: "prestateTracer",
        tracerConfig: { diffMode: false, disableCode: true, disableStorage: true },
      });
      assert.deepStrictEqual(bare[contract], { balance: 0n, nonce: 1 });

      const { pre, post } = yield* Debug.traceTransaction(hash, {
        tracer: "prestateTracer",
        tracerConfig: { diffMode: true },
      });
      assert.deepStrictEqual(pre[contract], { balance: 0n, nonce: 1, code });
      assert.deepStrictEqual(post[contract], { storage: { [slot]: Contract.word(7) } });
      assert.strictEqual(post[from]!.nonce, 2);
      assert.isTrue(post[from]!.balance! < pre[from]!.balance!);
    }),
  );

  it.effect("counts selectors, traces nothing, and runs a JavaScript tracer", () =>
    Effect.gen(function* () {
      const { hash } = yield* stored;
      // the selector is the first 4 bytes of the word stored, followed by 28 more
      assert.deepStrictEqual(yield* Debug.traceTransaction(hash, { tracer: "4byteTracer" }), {
        "0x00000000-28": 1,
      });
      assert.deepStrictEqual(yield* Debug.traceTransaction(hash, { tracer: "noopTracer" }), {});
      assert.deepStrictEqual(yield* Debug.traceTransaction(hash, { tracer: opcodes }), storing);
    }),
  );
});

anvil("debug: calls and blocks", (it) => {
  it.effect("traces a call, with every tracer anvil runs on one", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const request = { from: from!, to: contract, data: Contract.word(7) };

      const trace = yield* Debug.traceCall(request);
      assert.isFalse(trace.failed);
      assert.strictEqual(trace.returnValue, Contract.word(7));
      assert.deepStrictEqual(
        trace.structLogs.map((log) => log.op),
        storing,
      );
      const sstore = trace.structLogs[8]!;
      assert.strictEqual(sstore.pc, 21);
      assert.strictEqual(sstore.depth, 1);
      assert.deepStrictEqual(sstore.stack, [7n, 7n, 0n]);
      assert.deepStrictEqual(sstore.storage, { [slot]: Contract.word(7) });
      assert.isUndefined(sstore.memory);
      assert.strictEqual(trace.structLogs[9]!.gas, sstore.gas - sstore.gasCost);

      const bare = yield* Debug.traceCall(request, "latest", {
        enableMemory: true,
        enableReturnData: true,
        disableStack: true,
        disableStorage: true,
      });
      assert.strictEqual(bare.structLogs.length, storing.length);
      assert.isUndefined(bare.structLogs[8]!.stack);
      assert.isUndefined(bare.structLogs[8]!.storage);
      assert.deepStrictEqual(bare.structLogs[11]!.memory, [Contract.word(7)]);
      // nothing was called, so there is no return data to add
      assert.isUndefined(bare.structLogs[11]!.returnData);

      const frame = yield* Debug.traceCall(request, 1n, {
        tracer: "callTracer",
        tracerConfig: { withLog: true },
      });
      assert.strictEqual(frame.output, Contract.word(7));
      assert.strictEqual(frame.logs![0]!.data, Contract.word(7));

      const { pre, post } = yield* Debug.traceCall(request, "latest", {
        tracer: "prestateTracer",
        tracerConfig: { diffMode: true },
      });
      assert.strictEqual(post[from!]!.nonce, pre[from!]!.nonce! + 1);
      const prestate = yield* Debug.traceCall(request, "latest", { tracer: "prestateTracer" });
      assert.deepStrictEqual(prestate[contract]!.storage, { [slot]: Contract.word(0) });

      assert.deepStrictEqual(
        yield* Debug.traceCall(request, "latest", { tracer: "noopTracer" }),
        {},
      );
      assert.deepStrictEqual(
        yield* Debug.traceCall(request, "latest", { tracer: opcodes }),
        storing,
      );
      // anvil counts selectors for a transaction, not for a call
      const refused = yield* Effect.flip(
        Debug.traceCall(request, "latest", { tracer: "4byteTracer" }),
      );
      assert.strictEqual(refused._tag === "RpcError" && refused.reason._tag, "InvalidParams");
    }),
  );

  it.effect("traces a call on overridden state, in an overridden block, before a transaction", () =>
    Effect.gen(function* () {
      const { from, contract, receipt } = yield* stored;
      const [, other] = yield* Eth.accounts();
      const stateOverrides = { [other!]: { code: blockNumber } };

      const here = yield* Debug.traceCall({ to: other! }, "latest", {
        tracer: "callTracer",
        stateOverrides,
      });
      assert.strictEqual(here.output, Contract.word(2));
      const there = yield* Debug.traceCall({ to: other! }, "latest", {
        tracer: "callTracer",
        stateOverrides,
        blockOverrides: { number: 100n },
      });
      assert.strictEqual(there.output, Contract.word(100));
      const trace = yield* Debug.traceCall({ to: other! }, "latest", { stateOverrides });
      assert.strictEqual(trace.structLogs[0]!.op, "NUMBER");

      // on the state the block left, then on the one its first transaction ran on
      const request = { from, to: contract, data: Contract.word(9) };
      const after = yield* Debug.traceCall(request, receipt.blockNumber, {
        tracer: "prestateTracer",
      });
      const before = yield* Debug.traceCall(request, receipt.blockNumber, {
        tracer: "prestateTracer",
        txIndex: 0,
      });
      assert.deepStrictEqual(after[contract]!.storage, { [slot]: Contract.word(7) });
      assert.deepStrictEqual(before[contract]!.storage, { [slot]: Contract.word(0) });
    }),
  );

  it.effect("traces every transaction of a block, by number, hash and RLP", () =>
    Effect.gen(function* () {
      const { receipt, hash } = yield* stored;
      const rlp = yield* Debug.getRawBlock("latest");

      const calls = { tracer: "callTracer", tracerConfig: { withLog: true } } as const;
      const frames = [{ txHash: hash, result: yield* Debug.traceTransaction(hash, calls) }];
      assert.strictEqual(frames[0]!.result.logs![0]!.data, Contract.word(7));
      assert.deepStrictEqual(yield* Debug.traceBlockByNumber("latest", calls), frames);
      assert.deepStrictEqual(yield* Debug.traceBlockByNumber(receipt.blockNumber, calls), frames);
      assert.deepStrictEqual(yield* Debug.traceBlockByHash(receipt.blockHash, calls), frames);
      assert.deepStrictEqual(yield* Debug.traceBlock(rlp, calls), frames);

      const diff = { tracer: "prestateTracer", tracerConfig: { diffMode: true } } as const;
      assert.deepStrictEqual(yield* Debug.traceBlockByHash(receipt.blockHash, diff), [
        { txHash: hash, result: yield* Debug.traceTransaction(hash, diff) },
      ]);
      assert.deepStrictEqual(yield* Debug.traceBlock(rlp, { tracer: "4byteTracer" }), [
        { txHash: hash, result: { "0x00000000-28": 1 } },
      ]);
      assert.deepStrictEqual(yield* Debug.traceBlockByNumber("latest", { tracer: opcodes }), [
        { txHash: hash, result: storing },
      ]);
      assert.deepStrictEqual(yield* Debug.traceBlockByNumber("latest"), [
        { txHash: hash, result: yield* Debug.traceTransaction(hash) },
      ]);
      const genesis = yield* Effect.flip(Debug.traceBlockByNumber("earliest"));
      assert.strictEqual(genesis.message, "genesis is not traceable");
      yield* Anvil.mine();
      assert.deepStrictEqual(yield* Debug.traceBlockByNumber("latest"), []);
    }),
  );
});

anvil("debug: struct logs", (it) => {
  it.effect("traces the opcodes of a mined transaction, alone and in its block", () =>
    Effect.gen(function* () {
      const { receipt, hash } = yield* stored;
      const trace = yield* Debug.traceTransaction(hash);
      assert.isFalse(trace.failed);
      assert.strictEqual(BigInt(trace.gas), receipt.gasUsed);
      assert.strictEqual(trace.returnValue, Contract.word(7));
      assert.deepStrictEqual(
        trace.structLogs.map((log) => log.op),
        storing,
      );
      assert.deepStrictEqual(trace.structLogs[8]!.stack, [7n, 7n, 0n]);
      assert.deepStrictEqual(trace.structLogs[8]!.storage, { [slot]: Contract.word(7) });
      assert.strictEqual(trace.structLogs[17]!.gas, 0);

      const withMemory = yield* Debug.traceTransaction(hash, {
        enableMemory: true,
        enableReturnData: true,
        debug: false,
      });
      assert.deepStrictEqual(withMemory.structLogs[17]!.memory, [Contract.word(7)]);
      // the limit is a number of bytes, and the log that goes past it is the last
      const upTo = (limit: number) =>
        Effect.map(Debug.traceTransaction(hash, { limit, disableStack: true }), (limited) =>
          limited.structLogs.map((log) => [log.pc, log.op, log.stack]),
        );
      assert.deepStrictEqual(yield* upTo(1), [[0, "CALLDATASIZE", undefined]]);
      assert.deepStrictEqual(yield* upTo(100), [
        [0, "CALLDATASIZE", undefined],
        [1, "PUSH1", undefined],
      ]);
      assert.lengthOf(yield* upTo(0), storing.length);

      const entry = { txHash: hash, result: trace };
      assert.deepStrictEqual(yield* Debug.traceBlockByNumber("latest"), [entry]);
      assert.deepStrictEqual(yield* Debug.traceBlockByHash(receipt.blockHash), [entry]);
      assert.deepStrictEqual(yield* Debug.traceBlock(yield* Debug.getRawBlock("latest")), [entry]);
    }),
  );
});

describe("debug: types", () => {
  type Traced<Result> = Effect.Effect<Result, Method.Error, Transport.Transport>;
  type Entries<Result> = ReadonlyArray<
    | { readonly txHash: Hash.Hash; readonly result: Result }
    | { readonly txHash: Hash.Hash; readonly error: string }
  >;
  const hash = Contract.topic;

  it("types a trace by the tracer its options name", () => {
    expectTypeOf(Debug.traceTransaction(hash)).toEqualTypeOf<Traced<StructLog.Trace>>();
    expectTypeOf(Debug.traceTransaction(hash, {})).toEqualTypeOf<Traced<StructLog.Trace>>();
    expectTypeOf(Debug.traceTransaction(hash, { enableMemory: true, timeout: "1s" })).toEqualTypeOf<
      Traced<StructLog.Trace>
    >();
    expectTypeOf(
      Debug.traceTransaction(hash, { tracer: "callTracer", tracerConfig: { onlyTopCall: true } }),
    ).toEqualTypeOf<Traced<CallFrame.CallFrame>>();
    expectTypeOf(Debug.traceTransaction(hash, { tracer: "prestateTracer" })).toEqualTypeOf<
      Traced<Prestate.Prestate>
    >();
    expectTypeOf(
      Debug.traceTransaction(hash, {
        tracer: "prestateTracer",
        tracerConfig: { disableCode: true },
      }),
    ).toEqualTypeOf<Traced<Prestate.Prestate>>();
    expectTypeOf(
      Debug.traceTransaction(hash, { tracer: "prestateTracer", tracerConfig: { diffMode: true } }),
    ).toEqualTypeOf<Traced<Prestate.Diff>>();
    expectTypeOf(Debug.traceTransaction(hash, { tracer: "4byteTracer" })).toEqualTypeOf<
      Traced<Trace.FourByte>
    >();
    expectTypeOf(Debug.traceTransaction(hash, { tracer: "noopTracer" })).toEqualTypeOf<
      Traced<{ readonly [name: string]: never }>
    >();
    expectTypeOf(
      Debug.traceTransaction(hash, { tracer: "bigramTracer", tracerConfig: { any: "thing" } }),
    ).toEqualTypeOf<Traced<unknown>>();
  });

  it("types a tracer named by options built beforehand", () => {
    const calls = { tracer: "callTracer", timeout: "1s" } as const;
    expectTypeOf(Debug.traceTransaction(hash, calls)).toEqualTypeOf<Traced<CallFrame.CallFrame>>();
    const custom = { tracer: opcodes, timeout: "1s" };
    expectTypeOf(Debug.traceTransaction(hash, custom)).toEqualTypeOf<Traced<unknown>>();
  });

  it("types every tracing method the same way", () => {
    expectTypeOf(Debug.traceCall({})).toEqualTypeOf<Traced<StructLog.Trace>>();
    expectTypeOf(
      Debug.traceCall({}, "latest", { tracer: "callTracer", blockOverrides: { number: 1n } }),
    ).toEqualTypeOf<Traced<CallFrame.CallFrame>>();
    expectTypeOf(Debug.traceBlockByNumber(1n)).toEqualTypeOf<Traced<Entries<StructLog.Trace>>>();
    expectTypeOf(Debug.traceBlockByHash(hash, { tracer: "callTracer" })).toEqualTypeOf<
      Traced<Entries<CallFrame.CallFrame>>
    >();
    expectTypeOf(
      Debug.traceBlock("0x", { tracer: "prestateTracer", tracerConfig: { diffMode: true } }),
    ).toEqualTypeOf<Traced<Entries<Prestate.Diff>>>();
    expectTypeOf(Debug.traceBlock("0x", { tracer: opcodes })).toEqualTypeOf<
      Traced<Entries<unknown>>
    >();
  });
});
