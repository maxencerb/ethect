import { afterAll, assert, describe, layer } from "@effect/vitest";
import { Effect, Layer, Schema, Stream } from "effect";
import { Socket } from "effect/socket";
import { type Address, type RpcError, Transport } from "../../src/index.ts";
import { Eth, Method, Proof, type Transaction } from "../../src/rpc.ts";
import {
  type Failure,
  Http,
  httpUrl,
  ifServed,
  Node,
  noteUnserved,
  read,
  report,
  summary,
  wsUrl,
} from "./harness.ts";
import { alone } from "../harness/transports.ts";

// What anvil cannot show: the answers of a real client about a real chain.
// Read-only, and a few dozen calls a run. A call fails its test when the
// answer does not decode; a method the node does not serve is reported, and
// so is every field it sent that no definition read.

if (httpUrl !== undefined) afterAll(() => console.log(summary()));

const [withHashes, inFull] = Eth.getBlockByNumber.variants;

/** A call the node is expected to refuse: the error it answers with. */
const refusal = <A>(
  call: Effect.Effect<A, Failure, Transport.Transport>,
): Effect.Effect<RpcError.RpcError, Failure, Transport.Transport> =>
  Effect.matchEffect(call, {
    onSuccess: () => Effect.die("the node answered a call it had to refuse"),
    onFailure: (error) => (error._tag === "RpcError" ? Effect.succeed(error) : Effect.fail(error)),
  });

/** A call whose answer depends on the chain: what the node refused goes to the report. */
const orNote = <A>(what: string, call: Effect.Effect<A, Failure, Transport.Transport>) =>
  Effect.catchTag(ifServed(call), "RpcError", (error) =>
    Effect.sync(() => {
      report.notes.add(`${what}: ${error.message}`);
      return undefined;
    }),
  );

/**
 * Checks the proof of an account against the state root of the same block. Slot 0 is asked twice, beside one that nothing was written in.
 */
const proved = Effect.fnUntraced(function* (account: Address.Address) {
  const head = yield* read(Eth.blockNumber)();
  const block = yield* read(withHashes)(head, false);
  // a balanced endpoint may ask a node that has not the block yet
  if (block === null) return void report.notes.add(`a proof: no block ${head}`);
  const slots = ["0x0", `0x${"7e57".repeat(16)}`, "0x0"] as const;
  const proof = yield* orNote("a proof", read(Eth.getProof)(account, slots, head));
  if (proof === undefined) return;
  const checked = yield* Effect.orDie(Proof.verify(proof, block.stateRoot));
  assert.strictEqual(checked.storageProof[1]!.value, 0n);
  const lie = { ...proof, balance: proof.balance + 1n };
  const failure = yield* Effect.orDie(Effect.flip(Proof.verify(lie, block.stateRoot)));
  assert.strictEqual(failure.part, "account");
  const { length } = proof.storageProof[0]!.proof;
  report.notes.add(
    `proved ${account} at ${head}: ${proof.accountProof.length} nodes, and ${length} for a slot`,
  );
});

// `PUSH4 0xdeadbeef PUSH1 0 MSTORE PUSH1 4 PUSH1 28 REVERT`, as the code of a
// contract being created: any EVM reverts with those four bytes.
const reverting = "0x63deadbeef6000526004601cfd";

describe.skipIf(httpUrl === undefined)("a real node", () => {
  layer(Layer.provideMerge(Node.layer, Http(httpUrl ?? "")), { excludeTestServices: true })(
    "over HTTP",
    (it) => {
      /** A test that ends, without failing, at a method the node does not serve. */
      const check = (
        name: string,
        body: Effect.Effect<void, Failure, Node | Transport.Transport>,
      ) => it.effect(name, () => Effect.catchTag(body, "Unserved", noteUnserved));

      check(
        "says where its chain stands, under every tag",
        Effect.gen(function* () {
          const { chainId, block } = yield* Node;
          assert.isAbove(chainId, 0);
          const syncing = yield* read(Eth.syncing)();
          assert.isTrue(
            syncing === false || (syncing.highestBlock ?? 0n) >= (syncing.currentBlock ?? 0n),
          );

          const latest = (yield* read(withHashes)("latest", false))!;
          assert.isTrue(latest.number! > block.number!);
          for (const tag of ["safe", "finalized"] as const) {
            const tagged = yield* orNote(`the ${tag} block`, read(withHashes)(tag, false));
            if (tagged) assert.isTrue(tagged.number! <= latest.number! + 16n);
          }
          // geth has no hash, nonce or miner for it; reth has them all; some have no such block
          const pending = yield* orNote("the pending block", read(withHashes)("pending", false));
          if (pending) assert.isTrue(pending.parentHash.length === 66);
          yield* ifServed(read(Eth.config)());
        }),
      );

      check(
        "reads a block, its header and its transactions as one",
        Effect.gen(function* () {
          const { block } = yield* Node;
          assert.match(block.hash!, /^0x[0-9a-f]{64}$/);
          block.transactions.forEach((transaction, index) => {
            assert.strictEqual(transaction.blockHash, block.hash);
            assert.strictEqual(transaction.blockNumber, block.number);
            assert.strictEqual(transaction.transactionIndex, index);
          });
          const types = new Set(block.transactions.map((transaction) => transaction.type));
          report.notes.add(`transaction types in block ${block.number}: ${[...types].join(", ")}`);

          const header = yield* ifServed(read(Eth.getHeaderByHash)(block.hash!));
          if (header === undefined) return;
          assert.deepStrictEqual(
            [header!.number, header!.stateRoot, header!.timestamp, header!.miner],
            [block.number, block.stateRoot, block.timestamp, block.miner],
          );
        }),
      );

      check(
        "finds a transaction every way, with its receipt",
        Effect.gen(function* () {
          const { block, transaction } = yield* Node;
          if (transaction === undefined) return void report.notes.add("the block is empty");
          // field for field where both have it: a node may say less by hash than in a block
          const same = (found: Transaction.Transaction | null) =>
            assert.deepInclude(transaction, found!);
          same(yield* read(Eth.getTransactionByHash)(transaction.hash));
          same(
            yield* read(Eth.getTransactionByBlockHashAndIndex)(
              block.hash!,
              transaction.transactionIndex!,
            ),
          );

          const receipt = (yield* read(Eth.getTransactionReceipt)(transaction.hash))!;
          assert.strictEqual(receipt.transactionHash, transaction.hash);
          assert.strictEqual(receipt.blockHash, block.hash);
          assert.strictEqual(receipt.from, transaction.from);
          // a type with no name may leave its gas limit out
          if (transaction.gas !== undefined) assert.isTrue(receipt.gasUsed <= transaction.gas);

          const raw = yield* ifServed(read(Eth.getRawTransactionByHash)(transaction.hash));
          if (raw) assert.match(raw, /^0x[0-9a-f]+$/);
        }),
      );

      check(
        "reads the receipts of a block, and its logs",
        Effect.gen(function* () {
          const { block } = yield* Node;
          const logs = yield* read(Eth.getLogs)({ blockHash: block.hash! });
          for (const log of logs) {
            assert.strictEqual(log.blockHash, block.hash);
            assert.isNotTrue(log.removed);
          }
          // by number: zkSync does not take a block hash as an object
          const receipts = (yield* read(Eth.getBlockReceipts)(block.number!))!;
          assert.strictEqual(receipts.length, block.transactions.length);
          receipts.forEach((receipt, index) => {
            assert.strictEqual(receipt.transactionHash, block.transactions[index]!.hash);
            assert.strictEqual(receipt.transactionIndex, index);
          });
          const logged = receipts.reduce((count, receipt) => count + receipt.logs.length, 0);
          assert.strictEqual(logs.length, logged);
        }),
      );

      check(
        "reads the fee market",
        Effect.gen(function* () {
          const { block } = yield* Node;
          assert.isTrue((yield* read(Eth.gasPrice)()) >= 0n);
          const history = yield* read(Eth.feeHistory)(4, block.number!, [25, 75]);
          assert.strictEqual(history.gasUsedRatio.length, 4);
          assert.strictEqual(history.oldestBlock, block.number! - 3n);
          if (history.reward)
            assert.deepStrictEqual(
              history.reward.map((r) => r.length),
              [2, 2, 2, 2],
            );
          yield* ifServed(read(Eth.maxPriorityFeePerGas)());
          yield* ifServed(read(Eth.blobBaseFee)());
        }),
      );

      check(
        "reads the state of an account at a block, and proves it",
        Effect.gen(function* () {
          const { block, transaction } = yield* Node;
          if (transaction === undefined) return void report.notes.add("the block is empty");
          const at = block.number!;
          const account = transaction.to ?? transaction.from;
          assert.isTrue((yield* read(Eth.getBalance)(transaction.from, at)) >= 0n);
          assert.isAtLeast(yield* read(Eth.getTransactionCount)(transaction.from, at), 0);
          assert.match(yield* read(Eth.getCode)(account, at), /^0x[0-9a-f]*$/);
          const word = yield* read(Eth.getStorageAt)(account, "0x0", at);
          assert.match(word, /^0x[0-9a-f]{64}$/);

          // at the head: reth only proves the state of its last few blocks
          const proof = yield* orNote("a proof", read(Eth.getProof)(account, ["0x0"], "latest"));
          if (proof === undefined) return;
          assert.strictEqual(proof.address, account);
          assert.isAbove(proof.accountProof.length, 0);
          assert.strictEqual(proof.storageProof.length, 1);
          yield* proved(account);
        }),
      );

      check(
        "estimates and simulates a call",
        Effect.gen(function* () {
          const { transaction } = yield* Node;
          if (transaction === undefined) return void report.notes.add("the block is empty");
          const transfer = { from: transaction.from, to: transaction.from, value: 0n };
          // 21000 until a fork reprices a transfer, as the one after Osaka does
          assert.isTrue((yield* read(Eth.estimateGas)(transfer)) > 0n);
          // what a chain asks of a sender before it runs anything is its own business
          yield* orNote("an access list", read(Eth.createAccessList)(transfer));
          const simulated = yield* orNote(
            "a simulation",
            read(Eth.simulateV1.variants[1])(
              { blockStateCalls: [{ calls: [transfer] }] },
              "latest",
            ),
          );
          if (simulated) assert.strictEqual(simulated[0]!.calls[0]!.status, "success");
        }),
      );

      check(
        "answers a revert with its data, and an unknown method as one",
        Effect.gen(function* () {
          const reverted = yield* refusal(read(Eth.call)({ data: reverting }, "latest"));
          assert.deepStrictEqual(reverted.reason, {
            _tag: "ExecutionReverted",
            data: "0xdeadbeef",
          });

          const noSuchMethod = Method.make()("eth_noSuchMethod", [], Schema.Unknown);
          const unknown = yield* refusal(noSuchMethod());
          // a node says so with -32601; an endpoint in front of one may have a code of its own
          if (unknown.reason._tag !== "MethodNotFound") {
            report.notes.add(`an unknown method: ${unknown.code} ${unknown.message}`);
          }
        }),
      );

      // History that never changes, on the one chain whose history is known here.
      const mainnet = (
        name: string,
        body: Effect.Effect<void, Failure, Node | Transport.Transport>,
      ) =>
        check(
          `${name} (Ethereum mainnet)`,
          Effect.gen(function* () {
            const { chainId } = yield* Node;
            if (chainId === 1) return yield* body;
            report.notes.add("not Ethereum mainnet: its history was not read");
          }),
        );

      mainnet(
        "reads the first block of each fork since London",
        Effect.gen(function* () {
          for (const { fork, number, hash, has } of forks) {
            const block = yield* orNote(`the ${fork} block`, read(withHashes)(number, false));
            // a node may have dropped the history from before the merge
            if (block === undefined || block === null) {
              report.notes.add(`block ${number} (${fork}) is not kept by this node`);
              continue;
            }
            assert.strictEqual(block.hash, hash, fork);
            for (const field of has) assert.isDefined(block[field], `${fork}: ${field}`);
          }
        }),
      );

      mainnet(
        "reads every type of transaction, each with its receipt",
        Effect.gen(function* () {
          const block = (yield* read(inFull)(everyType.number, true))!;
          assert.strictEqual(block.hash, everyType.hash);
          for (const [type, index] of Object.entries(everyType.first)) {
            assert.strictEqual(block.transactions[index]!.type, type);
          }
          const { eip2930, eip4844, eip7702 } = byType(block.transactions);
          assert.isArray(eip2930!.accessList);
          assert.isAbove(eip4844!.blobVersionedHashes.length, 0);
          assert.isAbove(eip7702!.authorizationList.length, 0);

          // a node that keeps a block does not always keep its receipts
          const receipts = yield* read(Eth.getBlockReceipts)(everyType.number);
          if (receipts === null) {
            return void report.notes.add(`the receipts of block ${everyType.number} are not kept`);
          }
          assert.strictEqual(receipts.length, block.transactions.length);
          for (const [type, index] of Object.entries(everyType.first)) {
            assert.strictEqual(receipts[index]!.type, type);
            assert.strictEqual(receipts[index]!.transactionHash, block.transactions[index]!.hash);
          }
          assert.isDefined(receipts[everyType.first.eip4844]!.blobGasUsed);
        }),
      );
    },
  );
});

describe.skipIf(httpUrl === undefined || wsUrl === undefined)("a real node", () => {
  layer(
    alone(Transport.webSocket(wsUrl ?? "")).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
    { excludeTestServices: true },
  )("over WebSocket", (it) => {
    it.effect("pushes the header of the next block, and answers calls on the same connection", () =>
      Effect.gen(function* () {
        report.calls.push("eth_subscribe", "eth_chainId", "eth_unsubscribe");
        const [head] = yield* Eth.subscribe.newHeads().pipe(Stream.take(1), Stream.runCollect);
        assert.match(head!.hash!, /^0x[0-9a-f]{64}$/);
        assert.isAbove(yield* Eth.chainId(), 0);
      }),
    );
  });
});

/** The first block of each fork, and a field its header gained there. */
const forks = [
  {
    fork: "London",
    number: 12_965_000n,
    hash: "0x9b83c12c69edb74f6c8dd5d052765c1adf940e320bd1291696e6fa07829eee71",
    has: ["baseFeePerGas", "difficulty"],
  },
  {
    fork: "Paris",
    number: 15_537_394n,
    hash: "0x56a9bb0302da44b8c0b3df540781424684c3af04d0b7a38d72842b762076a664",
    has: ["baseFeePerGas", "mixHash"],
  },
  {
    fork: "Shanghai",
    number: 17_034_870n,
    hash: "0xe22c56f211f03baadcc91e4eb9a24344e6848c5df4473988f893b58223f5216c",
    has: ["withdrawalsRoot", "withdrawals"],
  },
  {
    fork: "Cancun",
    number: 19_426_587n,
    hash: "0xf8e2f40d98fe5862bc947c8c83d34799c50fb344d7445d020a8a946d891b62ee",
    has: ["blobGasUsed", "excessBlobGas", "parentBeaconBlockRoot"],
  },
  {
    fork: "Prague",
    number: 22_431_084n,
    hash: "0x50c8cab760b2948349c590461b166773c45d8f4858cccf5a43025ab2960152e8",
    has: ["requestsHash"],
  },
] as const;

/** A block that holds a transaction of every type, with the position of the first of each. */
const everyType = {
  number: 23_935_699n,
  hash: "0x401f3ba5d0c8240fb889981a8d80f4744409d21052a53df471c922beef54da68",
  first: { eip1559: 0, eip2930: 3, eip7702: 34, legacy: 36, eip4844: 71 },
} as const;

/** The first transaction of each type, by the name of the type. */
const byType = (transactions: ReadonlyArray<Transaction.Transaction>) => ({
  eip2930: transactions.find((transaction) => transaction.type === "eip2930"),
  eip4844: transactions.find((transaction) => transaction.type === "eip4844"),
  eip7702: transactions.find((transaction) => transaction.type === "eip7702"),
});
