import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { type Address, Hex, RpcError, Transaction as Bytes } from "../../src/index.ts";
import {
  type Authorization,
  BlockAccessList,
  Debug,
  Eth,
  type Method,
  Wallet,
} from "../../src/rpc.ts";
import { word } from "../harness/contract.ts";
import * as Fixtures from "../harness/fixtures.ts";
import { methods } from "../harness/namespaces.ts";

const exchanges = Fixtures.exchanges("eth_");

/** The result recorded in `name`, a `<method>/<file>`: what geth answered. */
const recorded = (name: string) =>
  exchanges.find((exchange) => exchange.name === name)!.response.result as Record<string, unknown>;

/** Reads `answer` as the result of `method`. */
const read = <M extends Method.Any>(method: M, answer: unknown) =>
  Schema.decodeUnknownEffect(method.result as Schema.Codec<M["result"]["Type"]>)(answer);

const without = (object: Record<string, unknown>, ...keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));

// the block recorded in `get-latest` was asked for with its transactions in full
const blockByNumber = Eth.getBlockByNumber.variants[1];

// What clients this suite has no node of answer with. Each shape is the one
// the client's source writes, laid over an exchange recorded with geth.
describe("answers of other clients", () => {
  const block = recorded("eth_getBlockByNumber/get-latest.io");
  const legacy = recorded("eth_getTransactionByHash/get-legacy-tx.io");
  const dynamicFee = recorded("eth_getTransactionByHash/get-dynamic-fee.io");
  const receipt = recorded("eth_getTransactionReceipt/get-legacy-receipt.io");
  const feeHistory = recorded("eth_feeHistory/fee-history.io");

  it.effect("geth's pending block has no hash, nonce or miner yet", () =>
    Effect.gen(function* () {
      // internal/ethapi/api.go, GetBlockByNumber: these three are set to nil
      const pending = yield* read(blockByNumber, {
        ...block,
        hash: null,
        nonce: null,
        miner: null,
      });
      assert.isNull(pending!.hash);
      assert.isNull(pending!.miner);
      assert.isUndefined(pending!.nonce);
      assert.strictEqual((yield* read(blockByNumber, block))!.miner, block.miner);
    }),
  );

  it.effect("geth's headers past Amsterdam carry an access list hash and a slot number", () =>
    Effect.gen(function* () {
      // internal/ethapi/api.go, RPCMarshalHeader
      const blockAccessListHash = `0x${"1b".repeat(32)}`;
      const header = yield* read(Eth.getHeaderByNumber, {
        ...block,
        blockAccessListHash,
        slotNumber: "0x2a",
      });
      assert.strictEqual(header!.blockAccessListHash, blockAccessListHash);
      assert.strictEqual(header!.slotNumber, 42n);
    }),
  );

  it.effect("zkSync leaves the type out of a legacy transaction", () =>
    Effect.gen(function* () {
      // zksync-era, api::Transaction: `type` is skipped when it is `None`, "None for Legacy"
      const transaction = yield* read(Eth.getTransactionByHash, without(legacy, "type"));
      assert.strictEqual(transaction!.type, "legacy");
      assert.strictEqual(transaction!.hash, legacy.hash);
      // inside a block too
      const [inBlock] = (yield* read(blockByNumber, {
        ...block,
        transactions: [without(legacy, "type")],
      }))!.transactions;
      assert.strictEqual(inBlock!.type, "legacy");
    }),
  );

  it.effect("a type padded with a zero is the type it says, not an unknown one", () =>
    Effect.gen(function* () {
      const transaction = (yield* read(Eth.getTransactionByHash, { ...dynamicFee, type: "0x02" }))!;
      assert.strictEqual(
        transaction.type === "eip1559" && transaction.maxFeePerGas,
        BigInt(dynamicFee.maxFeePerGas as string),
      );
      // and one that lacks what its type requires is refused, not read as unknown
      yield* Effect.flip(
        read(Eth.getTransactionByHash, { ...without(dynamicFee, "maxFeePerGas"), type: "0x02" }),
      );
      const padded = yield* read(Eth.getTransactionReceipt, {
        ...receipt,
        type: "0x00",
        status: "0x01",
      });
      assert.strictEqual(padded!.type, "legacy");
      assert.strictEqual(padded!.status, "success");
    }),
  );

  it.effect("zkSync's transactions from L1 are of a type of its own, and unsigned", () =>
    Effect.gen(function* () {
      // zksync-era, api::Transaction: `v`, `r` and `s` are skipped when `None`
      const priority = yield* read(Eth.getTransactionByHash, {
        ...without(legacy, "r", "s", "v"),
        type: "0xff",
      });
      assert.strictEqual(priority!.type, "0xff");
      assert.isUndefined(priority!.r);
      // a deposit of the OP stack is signed with zeros
      const deposit = yield* read(Eth.getTransactionByHash, { ...legacy, type: "0x7e" });
      assert.strictEqual(deposit!.r, legacy.r);
    }),
  );

  it.effect("a receipt may come without an effective gas price", () =>
    Effect.gen(function* () {
      // zksync-era, api::TransactionReceipt: an `Option`, so `null`; absent before London
      for (const answer of [
        { ...receipt, effectiveGasPrice: null },
        without(receipt, "effectiveGasPrice"),
      ]) {
        assert.isUndefined((yield* read(Eth.getTransactionReceipt, answer))!.effectiveGasPrice);
      }
      assert.strictEqual(
        (yield* read(Eth.getTransactionReceipt, receipt))!.effectiveGasPrice,
        BigInt(receipt.effectiveGasPrice as string),
      );
    }),
  );

  it.effect("a fee history may come without rewards, or without anything per block", () =>
    Effect.gen(function* () {
      assert.isUndefined((yield* read(Eth.feeHistory, { ...feeHistory, reward: null })).reward);
      assert.isUndefined((yield* read(Eth.feeHistory, without(feeHistory, "reward"))).reward);
      // asked about no block: geth (`gasUsedRatio` is a nil slice) and anvil
      for (const answer of [
        { oldestBlock: "0x0", gasUsedRatio: null },
        { oldestBlock: "0x0", gasUsedRatio: [] },
      ]) {
        assert.deepStrictEqual(yield* read(Eth.feeHistory, answer), {
          oldestBlock: 0n,
          baseFeePerGas: [],
          gasUsedRatio: [],
        });
      }
    }),
  );

  it.effect("a quantity without digits is zero", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* read(Eth.getTransactionByHash, { ...legacy, value: "0x" }))!.value,
        0n,
      );
      assert.strictEqual(yield* read(Eth.getTransactionCount, "0x"), 0);
    }),
  );

  it.effect("Erigon 2 does not say where a sync started", () =>
    Effect.gen(function* () {
      // turbo/jsonrpc/eth_system.go, Syncing: `currentBlock`, `highestBlock` and `stages`
      const status = yield* read(Eth.syncing, {
        currentBlock: "0x1",
        highestBlock: "0x2",
        stages: [],
      });
      assert.deepStrictEqual(status, { currentBlock: 1n, highestBlock: 2n });
    }),
  );

  it.effect("a node that syncs says the block it has reached, each in its own words", () =>
    Effect.gen(function* () {
      // cosmos/evm, rpc/backend/node_info.go, Syncing: the highest block is not known
      assert.deepStrictEqual(
        yield* read(Eth.syncing, { startingBlock: "0x1", currentBlock: "0x2" }),
        { startingBlock: 1n, currentBlock: 2n },
      );
      // nitro, execution/gethexec/sync_monitor.go, FullSyncProgressMap: it counts messages, and
      // `blockNum` is the number of its latest block
      const nitro = { consensusMaxMessageCount: 9, executionSyncTarget: 8, messageOfLastBlock: 7 };
      assert.deepStrictEqual(yield* read(Eth.syncing, { ...nitro, blockNum: 7 }), {
        currentBlock: 7n,
      });
    }),
  );

  it.effect("an object that names no block is no progress, and one may say it is in sync", () =>
    Effect.gen(function* () {
      for (const answer of [{}, { syncing: true }, { stages: [] }, { currentBlock: null }]) {
        const error = yield* Effect.flip(read(Eth.syncing, answer));
        assert.strictEqual(error._tag, "SchemaError");
      }
      assert.isFalse(yield* read(Eth.syncing, { syncing: false }));
      assert.isFalse(yield* read(Eth.syncing, { syncing: false, currentBlock: "0x1" }));
    }),
  );

  it.effect("the struct logs of an older geth have hex with no 0x", () =>
    Effect.gen(function* () {
      // eth/tracers/logger/logger.go of 1.16.0, formatLogs: the memory and the storage are
      // written with `%x`. Until 1.14 the return value was too
      const slot = word(2).slice(2);
      const log = { pc: 0, op: "SSTORE", gas: 9, gasCost: 3, depth: 1 };
      const trace = yield* read(Debug.traceTransaction.variants[0], {
        gas: 21_000,
        failed: false,
        returnValue: "",
        structLogs: [{ ...log, memory: [slot, `0X${slot}`], storage: { [slot]: slot } }],
      });
      assert.strictEqual(trace.returnValue, "0x");
      assert.deepStrictEqual(trace.structLogs, [
        { ...log, memory: [word(2), word(2)], storage: { [word(2)]: word(2) } },
      ]);
    }),
  );

  it.effect("the version of the protocol is a number, in hex, in JSON or in decimal", () =>
    Effect.gen(function* () {
      for (const answer of ["0x41", 65, "65"])
        assert.strictEqual(yield* read(Eth.protocolVersion, answer), 65);
      // no number, or one that a double does not hold
      for (const answer of ["", "1e3", "-5", " 65", "0x20000000000001", "9007199254740993"])
        yield* Effect.flip(read(Eth.protocolVersion, answer));
    }),
  );

  it.effect("addresses are read in whatever case they come, in every answer", () =>
    Effect.gen(function* () {
      // EIP-1191: an address checksummed for Rootstock fails EIP-55
      const rootstock = "0x5aaEB6053f3e94c9b9a09f33669435E7ef1bEAeD";
      const lowercase = rootstock.toLowerCase();
      assert.deepStrictEqual<ReadonlyArray<string>>(
        yield* read(Wallet.requestAccounts, [rootstock]),
        [lowercase],
      );
      assert.strictEqual(
        (yield* read(blockByNumber, { ...block, miner: rootstock }))!.miner,
        lowercase,
      );
      const [log] = yield* read(Eth.getLogs, [
        {
          address: rootstock,
          topics: [],
          data: "0x",
          blockHash: null,
          blockNumber: null,
          transactionHash: null,
          transactionIndex: null,
          logIndex: null,
        },
      ]);
      assert.strictEqual(log!.address, lowercase);
    }),
  );

  it.effect("hashes and data are read in lowercase, whatever case they come in", () =>
    Effect.gen(function* () {
      const shouted = (hex: unknown) => `0x${(hex as string).slice(2).toUpperCase()}`;
      const transaction = yield* read(Eth.getTransactionByHash, {
        ...legacy,
        hash: shouted(legacy.hash),
        input: shouted(legacy.input),
      });
      assert.strictEqual(transaction!.hash, legacy.hash);
      assert.strictEqual(transaction!.input, legacy.input);
    }),
  );
});

// What real nodes answered, recorded by `test/integration`: every answer that
// once did not decode, and those that settle what a client sends.
describe("answers recorded from the nodes themselves", () => {
  const exchanges = Fixtures.fromClients();
  const recordedFrom = (name: string) =>
    exchanges.find((exchange) => exchange.name === name)!.response.result;

  /** What a refusal recorded for a method has to be classified as. */
  const refusals: Record<string, RpcError.Reason> = {
    eth_call: { _tag: "ExecutionReverted", data: "0xdeadbeef" },
    eth_getProof: { _tag: "PrunedHistoryUnavailable" },
  };

  it.effect.each(exchanges)("$name", ({ request, response }) =>
    Effect.gen(function* () {
      if (response.error !== undefined) {
        const error = RpcError.fromWire(response.error as never);
        return assert.deepStrictEqual(error.reason, refusals[request.method]);
      }
      const variant = Fixtures.variantFor(methods.get(request.method)!, request.params ?? []);
      assert.isDefined(variant, "params not accepted");
      const result = variant!.result as Schema.Codec<unknown>;
      // read, and written back as a mock node would
      yield* Schema.encodeEffect(result)(
        yield* Schema.decodeUnknownEffect(result)(response.result),
      );
    }),
  );

  it.effect("zkSync: an EIP-1559 transaction without an access list has an empty one", () =>
    Effect.gen(function* () {
      const answer = recordedFrom("zksync-era/eth_getTransactionByHash-eip1559.io");
      assert.notProperty(answer, "accessList");
      const transaction = (yield* read(Eth.getTransactionByHash, answer))!;
      assert.deepStrictEqual(transaction.type === "eip1559" && transaction.accessList, []);
      const own = yield* read(
        Eth.getTransactionByHash,
        recordedFrom("zksync-era/eth_getTransactionByHash-eip712.io"),
      );
      assert.strictEqual(own!.type, "0x71");
    }),
  );

  it.effect("Tempo: a transaction that holds a list of calls has no target, value or input", () =>
    Effect.gen(function* () {
      const answer = recordedFrom("tempo/eth_getTransactionByHash-batch.io");
      const batch = (yield* read(Eth.getTransactionByHash, answer))!;
      assert.strictEqual(batch.type, "0x76");
      assert.typeOf(batch.gas, "bigint");
      for (const key of ["to", "value", "input", "r", "s"]) assert.notProperty(batch, key);
      const receipt = yield* read(
        Eth.getTransactionReceipt,
        recordedFrom("tempo/eth_getTransactionReceipt-batch.io"),
      );
      assert.deepStrictEqual([receipt!.type, receipt!.status], ["0x76", "success"]);
    }),
  );

  it.effect("the OP Stack's own record at the end of a block has no nonce and no target", () =>
    Effect.gen(function* () {
      const answer = recordedFrom("op-reth/eth_getTransactionByHash-post-exec.io");
      const record = (yield* read(Eth.getTransactionByHash, answer))!;
      assert.strictEqual(record.type, "0x7d");
      for (const key of ["nonce", "to", "r", "s"]) assert.notProperty(record, key);
      assert.deepStrictEqual(
        [record.gas, record.value, record.input],
        [0n, 0n, "0xcc0184043bccb6c5c4028209c4"],
      );
      const block = yield* read(
        blockByNumber,
        recordedFrom("op-reth/eth_getBlockByNumber-post-exec.io"),
      );
      assert.deepStrictEqual(
        block!.transactions.map(({ type }) => type),
        ["0x7e", "eip1559", "eip1559", "0x7d"],
      );
      assert.deepStrictEqual(block!.transactions.at(-1), record);
      // its receipt names the zero address, and no contract was created
      const receipt = yield* read(
        Eth.getTransactionReceipt,
        recordedFrom("op-reth/eth_getTransactionReceipt-post-exec.io"),
      );
      assert.strictEqual(receipt!.to, `0x${"00".repeat(20)}`);
      assert.isUndefined(receipt!.contractAddress);
    }),
  );

  it.effect(
    "a type with a list of calls: each client leaves out its own fields, and all are read",
    () =>
      Effect.gen(function* () {
        const absent = {
          // geth writes what the type does not have: no target, no data, no value
          geth: ["r", "s", "v"],
          reth: ["to", "input", "value", "gas", "r", "s", "v"],
          ethrex: ["to", "input", "value", "gas", "r", "s", "v"],
        };
        for (const [client, keys] of Object.entries(absent)) {
          const answer = recordedFrom(`${client}/eth_getTransactionByHash-frames.io`);
          const transaction = (yield* read(Eth.getTransactionByHash, answer))!;
          assert.deepStrictEqual([transaction.type, transaction.nonce], ["0x6", 0]);
          for (const key of keys) assert.notProperty(transaction, key);
          if (client === "geth")
            assert.deepStrictEqual([transaction.to, transaction.input], [null, "0x"]);
          const receipt = yield* read(
            Eth.getTransactionReceipt,
            recordedFrom(`${client}/eth_getTransactionReceipt-frames.io`),
          );
          assert.deepStrictEqual([receipt!.type, receipt!.to], ["0x6", null]);
        }
        const block = (yield* read(
          blockByNumber,
          recordedFrom("reth/eth_getBlockByNumber-frames.io"),
        ))!;
        assert.include(
          block.transactions.map(({ type }) => type),
          "0x6",
        );
      }),
  );

  it.effect("geth: a block holds an authorization with the greatest value of every field", () =>
    Effect.gen(function* () {
      const block = (yield* read(
        blockByNumber,
        recordedFrom("geth/eth_getBlockByNumber-greatest-authorization.io"),
      ))!;
      const transaction = (yield* read(
        Eth.getTransactionByHash,
        recordedFrom("geth/eth_getTransactionByHash-greatest-authorization.io"),
      ))!;
      assert.deepStrictEqual(block.transactions, [transaction]);
      assert.strictEqual(transaction.type, "eip7702");
      if (transaction.type !== "eip7702") return;
      const authorizationList: Authorization.List = [
        {
          chainId: 2n ** 256n - 1n,
          address: `0x${"ff".repeat(20)}` as Address.Address,
          nonce: 2n ** 64n - 1n,
          yParity: 255,
          r: `0x${"ff".repeat(32)}`,
          s: `0x${"ff".repeat(32)}`,
        },
      ];
      assert.deepStrictEqual(transaction.authorizationList, authorizationList);

      // the same shape in bytes: what the node read, written, is what it hashed
      const { input: data, r, s, yParity, to, value, nonce, gas, chainId } = transaction;
      const { maxFeePerGas, maxPriorityFeePerGas, accessList } = transaction;
      const signature = { r: BigInt(r), s: BigInt(s), yParity: yParity === 1 ? 1 : 0 } as const;
      const unsigned = {
        type: "eip7702",
        chainId,
        nonce,
        gas,
        to,
        value,
        data,
        maxFeePerGas,
        maxPriorityFeePerGas,
        accessList,
        authorizationList,
      };
      const raw = yield* Bytes.serialize(unsigned, signature);
      assert.strictEqual(yield* Bytes.hash(unsigned, signature), transaction.hash);
      assert.strictEqual(yield* Bytes.sender(raw), transaction.from);
      const parsed = yield* Bytes.parse(raw);
      assert.deepStrictEqual(parsed, { transaction: unsigned, signature });
      assert.strictEqual(yield* Bytes.serialize(parsed.transaction, parsed.signature), raw);
    }),
  );

  it.effect("Celo, before it was a rollup: a block has no uncles, and no hash of them", () =>
    Effect.gen(function* () {
      const block = (yield* read(
        blockByNumber,
        recordedFrom("celo/eth_getBlockByNumber-before-rollup.io"),
      ))!;
      assert.notProperty(block, "sha3Uncles");
      assert.deepStrictEqual(block.uncles, []);
      assert.strictEqual(block.transactions.length, 1);
    }),
  );

  it.effect("Monad: the error of a simulated call that reverted has no code, and is a revert", () =>
    Effect.gen(function* () {
      const [block] = yield* read(
        Eth.simulateV1.variants[1],
        recordedFrom("monad/eth_simulateV1-revert.io"),
      );
      const { status, error } = block!.calls[1]!;
      assert.strictEqual(status, "failure");
      assert.strictEqual(RpcError.fromWire(error!).reason._tag, "ExecutionReverted");
    }),
  );

  it.effect("Filecoin: the nonces of a prestateTracer are in hex", () =>
    Effect.gen(function* () {
      const state = yield* read(
        Debug.traceTransaction.variants[3],
        recordedFrom("filecoin/debug_traceTransaction-prestate.io"),
      );
      assert.deepStrictEqual(
        Object.values(state).map(({ nonce }) => nonce),
        [0x57a3, 0],
      );
    }),
  );

  it.effect(
    "Sepolia: a call frame splits its gas, and one that gives state back is below zero",
    () =>
      Effect.gen(function* () {
        const answer = recordedFrom("sepolia/debug_traceCall-state-gas.io");
        const schema = Debug.traceCall.variants[1].result;
        const frame = yield* Schema.decodeUnknownEffect(schema)(answer);
        assert.deepStrictEqual(
          [frame.gasUsed, frame.regularGasUsed, frame.stateGasUsed, frame.gasRefund],
          [24_180n, 30_224n, 0n, 6_044n],
        );
        const [made] = frame.calls!;
        assert.strictEqual(made!.stateGasUsed, -97_920n);
        assert.notProperty(made, "gasRefund");
        // and it is written back as it came
        const written = yield* Schema.encodeEffect(schema)(frame);
        assert.deepStrictEqual(Fixtures.lost(answer, written), []);
        assert.strictEqual(written.calls![0]!.stateGasUsed, "-0x17e80");
      }),
  );

  it.effect("geth: a call frame says what it had for state when it started", () =>
    Effect.gen(function* () {
      const answer = recordedFrom("geth/debug_traceCall-state-gas.io");
      const schema = Debug.traceCall.variants[1].result;
      const frame = yield* Schema.decodeUnknownEffect(schema)(answer);
      const clears = frame.calls![0]!;
      const after = clears.calls![0]!;
      assert.deepStrictEqual(
        [frame, clears, after].map((call) => call.stateGasReservoir),
        [0n, 0n, 97_920n],
      );
      assert.strictEqual(clears.regularGasUsed, 3_119n);
      assert.deepStrictEqual(Fixtures.lost(answer, yield* Schema.encodeEffect(schema)(frame)), []);
    }),
  );

  it.effect("geth and reth: a struct log says what its opcode takes for state, or gives back", () =>
    Effect.gen(function* () {
      const schema = Debug.traceCall.variants[0].result;
      const inNumbers = recordedFrom("geth/debug_traceCall-state-gas-logs.io");
      const inHex = recordedFrom("reth/debug_traceCall-state-gas-logs.io");
      const geth = yield* Schema.decodeUnknownEffect(schema)(inNumbers);
      const reth = yield* Schema.decodeUnknownEffect(schema)(inHex);

      assert.deepStrictEqual(reth.structLogs, geth.structLogs);
      const stores = geth.structLogs.filter((log) => log.op === "SSTORE");
      assert.deepStrictEqual(
        stores.map((log) => log.stateGasCost),
        [97_920, -97_920],
      );
      const last = geth.structLogs.find((log) => log.op === "STOP")!;
      assert.strictEqual(last.stateGasReservoir, 97_920);
      assert.notProperty(last, "stateGasCost");

      const totals = [geth.regularGasUsed, geth.stateGasUsed, geth.gasRefund];
      assert.deepStrictEqual(totals, [30_224, 0, 6_044]);
      assert.deepStrictEqual([reth.stateGasUsed, reth.gasRefund], [0, 6_044]);

      // read, and written back as a mock node would
      const written = yield* Schema.encodeEffect(schema)(geth);
      assert.deepStrictEqual(written, inNumbers);
      // the name that reth 2.12 has for `regularGasUsed`, which it gives up in its next release
      const lost = Fixtures.lost(inHex, yield* Schema.encodeEffect(schema)(reth));
      assert.deepStrictEqual(lost, ["$.executionGasUsed"]);
    }),
  );

  it.effect("a proof that is null is an empty one", () =>
    Effect.gen(function* () {
      const account = yield* read(Eth.getProof, recordedFrom("bsc/eth_getProof-no-proof.io"));
      assert.deepStrictEqual(account.accountProof, []);
      const slot = yield* read(Eth.getProof, recordedFrom("kaia/eth_getProof.io"));
      assert.deepStrictEqual(slot.storageProof[0]!.proof, []);
      assert.isAbove(slot.accountProof.length, 0);
    }),
  );

  it.effect("Arbitrum: a chain without blobs has no blob base fee", () =>
    Effect.gen(function* () {
      assert.isNull(
        yield* read(Eth.blobBaseFee, recordedFrom("arbitrum-nitro/eth_blobBaseFee.io")),
      );
    }),
  );

  it.effect("Polygon: forks start at a block, and none may be the current one", () =>
    Effect.gen(function* () {
      const config = yield* read(Eth.config, recordedFrom("polygon-bor/eth_config.io"));
      assert.isNull(config.current);
      assert.isNumber(config.next!.activationBlock);
      assert.isUndefined(config.next!.activationTime);
      assert.isNull(config.next!.blobSchedule);
    }),
  );

  it.effect("Scroll: a proof names no codeHash", () =>
    Effect.gen(function* () {
      const proof = yield* read(Eth.getProof, recordedFrom("scroll/eth_getProof.io"));
      assert.isUndefined(proof.codeHash);
      assert.strictEqual(proof.storageProof.length, 1);
    }),
  );

  it.effect("geth and Nethermind: the pending block has no hash, nonce or miner; reth's has", () =>
    Effect.gen(function* () {
      const pending = Eth.getBlockByNumber.variants[0];
      for (const client of ["geth", "nethermind"]) {
        const block = (yield* read(
          pending,
          recordedFrom(`${client}/eth_getBlockByNumber-pending.io`),
        ))!;
        assert.deepStrictEqual([block.hash, block.miner, block.nonce], [null, null, undefined]);
      }
      const whole = (yield* read(pending, recordedFrom("reth/eth_getBlockByNumber-pending.io")))!;
      assert.match(whole.hash!, /^0x[0-9a-f]{64}$/);
      assert.match(whole.miner!, /^0x[0-9a-f]{40}$/);
    }),
  );

  it.effect("the fork after Osaka: a header's access list hash and slot, and the list itself", () =>
    Effect.gen(function* () {
      const header = (yield* read(
        Eth.getHeaderByNumber,
        recordedFrom("sepolia/eth_getHeaderByNumber.io"),
      ))!;
      assert.match(header.blockAccessListHash!, /^0x[0-9a-f]{64}$/);
      assert.isAbove(Number(header.slotNumber), 0);

      // reth writes storage keys and values as numbers: they are 32-byte words all the same
      const accessList = (yield* read(
        Eth.getBlockAccessList,
        recordedFrom("sepolia/eth_getBlockAccessList.io"),
      ))!;
      const written = accessList.flatMap(({ storageChanges }) => storageChanges);
      assert.isAbove(written.length, 0);
      for (const { key, changes } of written) {
        assert.match(key, /^0x[0-9a-f]{64}$/);
        for (const { value } of changes) assert.match(value, /^0x[0-9a-f]{64}$/);
      }
    }),
  );

  it.effect("geth's names in an access list are read as those of the specification", () =>
    Effect.gen(function* () {
      const list = (yield* read(
        Eth.getBlockAccessList,
        recordedFrom("geth/eth_getBlockAccessList.io"),
      ))!;
      const [history, requests, sender, created] = list;
      assert.deepStrictEqual(history!.storageChanges, [
        {
          key: `0x${"2".padStart(64, "0")}`,
          changes: [
            {
              index: 0,
              value: "0x5f0b21d4a3697ea04a7292bdab6ba1616ea8b9a9d9aa2c1fe23e25dc85af2923",
            },
          ],
        },
      ]);
      assert.lengthOf(requests!.storageReads, 4);
      assert.deepStrictEqual(sender!.balanceChanges, [{ index: 1, value: 0x3635c8e2049344c364n }]);
      assert.deepStrictEqual(sender!.nonceChanges, [{ index: 1, value: 1 }]);
      const [{ index, code }] = created!.codeChanges as [{ index: number; code: Hex.Hex }];
      assert.strictEqual(index, 1);
      assert.isAbove(Hex.size(code), 0);
      // written again, the names are those of the specification, and it reads as it did
      const written = yield* Schema.encodeEffect(BlockAccessList.schema)(list);
      assert.notMatch(
        JSON.stringify(written),
        /blockAccessIndex|post(Value|Balance|Nonce)|newCode|slot/,
      );
      assert.deepStrictEqual(written[2]!.nonceChanges, [{ index: "0x1", value: "0x1" }]);
      assert.deepStrictEqual(
        yield* Schema.decodeUnknownEffect(BlockAccessList.schema)(written),
        list,
      );
    }),
  );

  const account = {
    address: `0x${"ab".repeat(20)}`,
    storageChanges: [],
    storageReads: [],
    balanceChanges: [],
    nonceChanges: [],
    codeChanges: [],
  };
  const accessList = (fields: object) =>
    Schema.decodeUnknownEffect(BlockAccessList.schema)([{ ...account, ...fields }]);

  it.effect(
    "an access list is read struct by struct, each with the names of one or the other",
    () =>
      Effect.gen(function* () {
        const [read] = yield* accessList({
          storageChanges: [
            {
              key: "0x1",
              slotChanges: undefined,
              changes: [{ blockAccessIndex: "0x2", postValue: "0x3" }],
            },
            { slot: "0x4", slotChanges: [{ index: "0x5", value: "0x6" }] },
          ],
          // a field neither knows is left out, as in every answer
          balanceChanges: [{ index: "0x1", value: "0x2", since: "0x3" }],
        });
        const word = (n: number) => `0x${String(n).padStart(64, "0")}`;
        assert.deepStrictEqual<unknown>(read!.storageChanges, [
          { key: word(1), changes: [{ index: 2, value: word(3) }] },
          { key: word(4), changes: [{ index: 5, value: word(6) }] },
        ]);
        assert.deepStrictEqual(read!.balanceChanges, [{ index: 1, value: 2n }]);
      }),
  );

  it.effect("an access list with a name of another struct, or with half of each, is refused", () =>
    Effect.gen(function* () {
      const refused = [
        { balanceChanges: [{ blockAccessIndex: "0x1", postNonce: "0x1" }] },
        { nonceChanges: [{ blockAccessIndex: "0x1", postBalance: "0x1" }] },
        { codeChanges: [{ blockAccessIndex: "0x1", postValue: "0x01" }] },
        {
          storageChanges: [
            { slot: "0x1", slotChanges: [{ blockAccessIndex: "0x1", newCode: "0x1" }] },
          ],
        },
        { balanceChanges: [{ index: "0x1", postBalance: "0x1" }] },
        { storageChanges: [{ key: "0x1", slotChanges: [] }] },
      ];
      for (const fields of refused) {
        const error = yield* Effect.flip(accessList(fields));
        assert.strictEqual(error._tag, "SchemaError", JSON.stringify(fields));
      }
    }),
  );

  it.effect(
    "geth: a simulated call says the most gas it held, and BSC's header its block's size",
    () =>
      Effect.gen(function* () {
        const [block] = yield* read(
          Eth.simulateV1.variants[1],
          recordedFrom("geth/eth_simulateV1.io"),
        );
        assert.strictEqual(block!.calls[0]!.maxUsedGas, 21_000n);
        const header = yield* read(
          Eth.getHeaderByNumber,
          recordedFrom("bsc/eth_getHeaderByNumber.io"),
        );
        assert.isAbove(Number(header!.size), 0);
      }),
  );

  it.effect("geth pushes its progress under a status, and false once it is in sync", () =>
    Effect.gen(function* () {
      const pushed = Schema.decodeUnknownEffect(Eth.subscribe.syncing.item);
      const progress = { startingBlock: 1n, currentBlock: 2n, highestBlock: 3n };
      const wrapped = { syncing: true, status: progress } as const;
      // eth/downloader/api.go, SyncingResult, whose `status` is the struct of interfaces.go: it
      // names no key for JSON, so they are Go's, and its numbers are JSON numbers
      const geth = { StartingBlock: 1, CurrentBlock: 2, HighestBlock: 3, PulledStates: 0 };
      assert.deepStrictEqual(yield* pushed({ syncing: true, status: geth }), wrapped);
      // as geth's own documentation shows it, and with the quantities of `eth_syncing`
      const shown = { startingBlock: 1, currentBlock: 2, highestBlock: 3 };
      const hex = { startingBlock: "0x1", currentBlock: "0x2", highestBlock: "0x3" };
      assert.deepStrictEqual(yield* pushed({ syncing: true, status: shown }), wrapped);
      assert.deepStrictEqual(yield* pushed({ syncing: true, status: hex }), wrapped);
      // or the progress alone, as `eth_syncing` answers it
      assert.deepStrictEqual(yield* pushed(hex), progress);
      assert.isFalse(yield* pushed(false));
      assert.isFalse(yield* pushed({ syncing: false, status: shown }));
      // a status that cannot be read is not a progress with nothing in it
      for (const status of [{}, { blocks: 1 }, { CurrentBlock: "two" }, null]) {
        yield* Effect.flip(pushed({ syncing: true, status }));
      }
    }),
  );
});
