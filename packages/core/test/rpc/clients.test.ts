import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Hex, RpcError } from "../../src/index.ts";
import { BlockAccessList, Eth, type Method, Wallet } from "../../src/rpc.ts";
import * as Fixtures from "../harness/fixtures.ts";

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
      assert.strictEqual(yield* read(Eth.chainId, "0x"), 0);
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
  const definitions = Fixtures.definitions(Eth);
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
      const variant = Fixtures.variantFor(definitions.get(request.method)!, request.params ?? []);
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
});
