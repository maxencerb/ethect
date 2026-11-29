import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Hash, type Hex } from "../../src/index.ts";
import { type BlockOverride, Eth, Net, type StateOverride, Web3 } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import { mined, transfer } from "../harness/chain.ts";
import * as Contract from "../harness/contract.ts";

const ether = 10n ** 18n;

anvil("eth: client", (it) => {
  it.effect("describes the node", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Eth.chainId(), 31337);
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
      assert.strictEqual(yield* Eth.syncing(), false);
      assert.strictEqual((yield* Eth.accounts()).length, 10);
      assert.match(yield* Eth.coinbase(), /^0x[0-9a-f]{40}$/);
      assert.isNumber(yield* Eth.protocolVersion());
      const config = yield* Eth.config();
      assert.strictEqual(config.current!.chainId, 31337);

      assert.strictEqual(yield* Net.version(), 31337);
      assert.isTrue(yield* Net.listening());
      assert.match(yield* Web3.clientVersion(), /^anvil/);
      assert.strictEqual(yield* Web3.sha3("0x"), Hash.keccak256(new Uint8Array()));
    }),
  );
});

anvil("eth: blocks", (it) => {
  it.effect("reads blocks by number and hash, with hashes or transactions", () =>
    Effect.gen(function* () {
      const { transactionHash: hash } = yield* transfer;
      const block = (yield* Eth.getBlockByNumber("latest", false))!;
      assert.strictEqual(block.number, 1n);
      assert.deepStrictEqual(block.transactions, [hash]);

      const full = (yield* Eth.getBlockByHash(block.hash!, true))!;
      assert.strictEqual(full.transactions[0]!.hash, hash);
      assert.strictEqual(full.transactions[0]!.type, "eip1559");

      assert.deepStrictEqual(yield* Eth.getBlockByNumber(1n, false), block);
      assert.deepStrictEqual(yield* Eth.getBlockByHash(block.hash!, false), block);
      assert.deepStrictEqual(yield* Eth.getBlockByNumber(1n, true), full);
      assert.isNull(yield* Eth.getBlockByNumber(99n, false));

      // with a boolean only known as the program runs
      for (const [inFull, expected] of [[false, block] as const, [true, full] as const]) {
        const wanted: boolean = inFull;
        assert.deepStrictEqual(yield* Eth.getBlockByNumber(1n, wanted), expected);
        assert.deepStrictEqual(yield* Eth.getBlockByHash(block.hash!, wanted), expected);
      }
    }),
  );

  it.effect("reads headers, counts and receipts of a block", () =>
    Effect.gen(function* () {
      const { transactionHash: hash } = yield* transfer;
      const header = (yield* Eth.getHeaderByNumber("latest"))!;
      assert.strictEqual(header.number, 1n);
      assert.deepStrictEqual(yield* Eth.getHeaderByHash(header.hash!), header);

      assert.strictEqual(yield* Eth.getBlockTransactionCountByNumber("latest"), 1);
      assert.strictEqual(yield* Eth.getBlockTransactionCountByHash(header.hash!), 1);
      assert.strictEqual(yield* Eth.getUncleCountByBlockNumber("latest"), 0);
      assert.strictEqual(yield* Eth.getUncleCountByBlockHash(header.hash!), 0);
      assert.isNull(yield* Eth.getUncleByBlockNumberAndIndex("latest", 0));
      assert.isNull(yield* Eth.getUncleByBlockHashAndIndex(header.hash!, 0));

      const receipts = (yield* Eth.getBlockReceipts({ blockHash: header.hash! }))!;
      assert.strictEqual(receipts[0]!.transactionHash, hash);
      assert.strictEqual(receipts[0]!.status, "success");
      // before Amsterdam a block has no access list
      assert.isNull(yield* Eth.getBlockAccessList("latest"));
    }),
  );
});

anvil("eth: transactions", (it) => {
  it.effect("reads a transaction every way it can be found", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const { transactionHash: hash } = yield* transfer;
      const transaction = (yield* Eth.getTransactionByHash(hash))!;
      assert.strictEqual(transaction.from, from);
      assert.strictEqual(transaction.to, to);
      assert.strictEqual(transaction.value, 1n);
      assert.strictEqual(transaction.nonce, 0);
      assert.strictEqual(transaction.blockNumber, 1n);

      const byNumber = yield* Eth.getTransactionByBlockNumberAndIndex("latest", 0);
      const byHash = yield* Eth.getTransactionByBlockHashAndIndex(transaction.blockHash!, 0);
      const bySender = yield* Eth.getTransactionBySenderAndNonce(from!, 0);
      assert.deepStrictEqual(byNumber, transaction);
      assert.deepStrictEqual(byHash, transaction);
      assert.strictEqual(bySender?.hash, hash);
      assert.isNull(yield* Eth.getTransactionByHash(transaction.blockHash!));

      const raw = (yield* Eth.getRawTransactionByHash(hash))!;
      assert.match(raw, /^0x02/);
      assert.strictEqual(yield* Eth.getRawTransactionByBlockNumberAndIndex("latest", 0), raw);
      assert.strictEqual(
        yield* Eth.getRawTransactionByBlockHashAndIndex(transaction.blockHash!, 0),
        raw,
      );
      assert.deepStrictEqual(yield* Eth.pendingTransactions(), []);
    }),
  );

  it.effect("reads the receipt of a transfer and of a contract creation", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const receipt = yield* transfer;
      assert.deepStrictEqual(yield* Eth.getTransactionReceipt(receipt.transactionHash), receipt);
      assert.isNull(yield* Eth.getTransactionReceipt(receipt.blockHash));
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.type, "eip1559");
      assert.strictEqual(receipt.gasUsed, 21000n);
      assert.strictEqual(receipt.transactionIndex, 0);
      assert.isUndefined(receipt.contractAddress);

      const contract = yield* Contract.deploy(from!);
      assert.notStrictEqual(yield* Eth.getCode(contract, "latest"), "0x");
    }),
  );
});

anvil("eth: state", (it) => {
  it.effect("reads balances, nonces, code and storage", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      assert.strictEqual(yield* Eth.getBalance(from!, "latest"), 10_000n * ether);
      assert.strictEqual(yield* Eth.getBalance(from!), 10_000n * ether);
      assert.strictEqual(yield* Eth.getTransactionCount(from!, "latest"), 0);
      assert.strictEqual(yield* Eth.getCode(from!), "0x");

      const contract = yield* Contract.deploy(from!);
      yield* Contract.store(from!, contract, 7);
      assert.strictEqual(yield* Eth.getTransactionCount(from!, "latest"), 2);
      assert.strictEqual(yield* Eth.getStorageAt(contract, "0x0", "latest"), Contract.word(7));
      assert.strictEqual(yield* Eth.getStorageAt(contract, "0x0", 1n), Contract.word(0));
      assert.deepStrictEqual(
        yield* Eth.getStorageValues({ [contract]: [Contract.word(0)] }, "latest"),
        { [contract]: [Contract.word(7)] },
      );

      const account = (yield* Eth.getAccount(contract, "latest"))!;
      assert.strictEqual(account.nonce, 1);
      const proof = yield* Eth.getProof(contract, [Contract.word(0)], "latest");
      assert.strictEqual(proof.address, contract);
      assert.strictEqual(proof.codeHash, account.codeHash);
      assert.strictEqual(proof.storageProof[0]!.value, 7n);

      // a slot written short is the same slot, in every method that takes one
      assert.deepStrictEqual(yield* Eth.getProof(contract, ["0x0"], "latest"), proof);
      assert.deepStrictEqual(yield* Eth.getStorageValues({ [contract]: ["0x0"] }, "latest"), {
        [contract]: [Contract.word(7)],
      });
    }),
  );
});

anvil("eth: execution", (it) => {
  it.effect("calls, estimates and builds access lists", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const request = { from: from!, to: contract, data: Contract.word(5) };
      assert.strictEqual(yield* Eth.call(request, "latest"), Contract.word(5));
      assert.strictEqual(yield* Eth.call(request), Contract.word(5));
      assert.isTrue((yield* Eth.estimateGas(request, "latest")) > 21000n);
      assert.strictEqual(yield* Eth.estimateGas({ from: from!, to: to!, value: 1n }), 21000n);

      const { accessList, gasUsed } = yield* Eth.createAccessList(request, "latest");
      assert.strictEqual(accessList[0]!.address, contract);
      assert.isTrue(gasUsed > 21000n);
    }),
  );

  it.effect("applies state and block overrides to a call", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      // the contract's code, planted on an account that has none
      const contract = yield* Contract.deploy(from!);
      const code = yield* Eth.getCode(contract, "latest");
      const result = yield* Eth.call({ to: to!, data: Contract.word(9) }, "latest", {
        [to!]: { code, balance: 1n },
      });
      assert.strictEqual(result, Contract.word(9));
    }),
  );

  it.effect("applies every field of a state override and of a block override", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      // code that returns the word one instruction pushes, planted with `code`
      const returning = (instruction: string): Hex.Hex => `0x${instruction}5f5260205ff3`;
      const call = (
        code: Hex.Hex,
        account: StateOverride.Account,
        block?: BlockOverride.BlockOverride,
      ) => Eth.call({ to: to! }, "latest", { [to!]: { ...account, code } }, block);
      const sload = returning("5f54");
      const [selfBalance, coinbase, timestamp, number, prevRandao, gasLimit, baseFee] = [
        "47",
        "41",
        "42",
        "43",
        "44",
        "45",
        "48",
      ].map(returning);

      assert.strictEqual(
        yield* call(sload, { stateDiff: { "0x0": Contract.word(7) } }),
        Contract.word(7),
      );
      assert.strictEqual(
        yield* call(sload, { state: { "0x0": Contract.word(8) } }),
        Contract.word(8),
      );
      assert.strictEqual(yield* call(selfBalance!, { balance: 9n }), Contract.word(9));

      assert.strictEqual(yield* call(number!, {}, { number: 1000n }), Contract.word(1000));
      assert.strictEqual(yield* call(timestamp!, {}, { time: 2000n }), Contract.word(2000));
      assert.strictEqual(
        yield* call(gasLimit!, {}, { gasLimit: 30_000_001n }),
        Contract.word(30_000_001),
      );
      // a call that names no price is run with no base fee: this one pays it
      assert.strictEqual(
        yield* Eth.call(
          { from: from!, to: to!, maxFeePerGas: 4n },
          "latest",
          { [to!]: { code: baseFee! } },
          { baseFeePerGas: 4n },
        ),
        Contract.word(4),
      );
      assert.strictEqual(
        yield* call(prevRandao!, {}, { prevRandao: Contract.word(5) }),
        Contract.word(5),
      );
      assert.strictEqual(
        yield* call(coinbase!, {}, { feeRecipient: to! }),
        `0x${to!.slice(2).padStart(64, "0")}`,
      );
    }),
  );

  it.effect("simulates a sequence of calls", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const [block] = yield* Eth.simulateV1(
        {
          blockStateCalls: [
            {
              stateOverrides: { [from!]: { balance: ether } },
              calls: [
                { from: from!, to: to!, value: 1n },
                { from: from!, to: contract, data: Contract.word(3) },
                { from: from!, to: contract },
              ],
            },
          ],
        },
        "latest",
      );
      assert.strictEqual(block!.number, 2n);
      const [sent, stored, reverted] = block!.calls;
      assert.strictEqual(sent!.status, "success");
      assert.strictEqual(stored!.returnData, Contract.word(3));
      assert.deepStrictEqual(stored!.logs![0]!.topics, [Contract.topic]);
      assert.strictEqual(reverted!.status, "failure");
      assert.strictEqual(reverted!.error!.code, 3);
    }),
  );
});

anvil("eth: fees", (it) => {
  it.effect("reads the fee market", () =>
    Effect.gen(function* () {
      yield* transfer;
      assert.isTrue((yield* Eth.gasPrice()) > 0n);
      assert.isTrue((yield* Eth.maxPriorityFeePerGas()) > 0n);
      assert.isTrue((yield* Eth.baseFee()) > 0n);
      assert.isTrue((yield* Eth.blobBaseFee())! > 0n);

      const history = yield* Eth.feeHistory(1, "latest", [25, 75]);
      assert.strictEqual(history.oldestBlock, 1n);
      assert.strictEqual(history.baseFeePerGas.length, 2);
      assert.strictEqual(history.gasUsedRatio.length, 1);
      assert.strictEqual(history.reward![0]!.length, 2);

      // asked about no block, anvil sends no base fee at all
      assert.deepStrictEqual(yield* Eth.feeHistory(0, "latest", []), {
        oldestBlock: 0n,
        baseFeePerGas: [],
        gasUsedRatio: [],
      });
    }),
  );
});

anvil("eth: logs and filters", (it) => {
  it.effect("finds logs by address, topic and block", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const { transactionHash: hash } = yield* Contract.store(from!, contract, 1);

      const logs = yield* Eth.getLogs({ address: contract, fromBlock: 0n, toBlock: "latest" });
      assert.strictEqual(logs.length, 1);
      assert.strictEqual(logs[0]!.transactionHash, hash);
      assert.strictEqual(logs[0]!.data, Contract.word(1));
      assert.strictEqual(logs[0]!.logIndex, 0);
      assert.isFalse(logs[0]!.removed);

      const byTopic = yield* Eth.getLogs({ topics: [[Contract.topic]], fromBlock: "earliest" });
      const byBlock = yield* Eth.getLogs({ blockHash: logs[0]!.blockHash!, address: [contract] });
      assert.deepStrictEqual(byTopic, logs);
      assert.deepStrictEqual(byBlock, logs);
      assert.deepStrictEqual(yield* Eth.getLogs({ topics: [Contract.word(1)] }), []);
    }),
  );

  it.effect("polls log, block and pending transaction filters", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      const logFilter = yield* Eth.newFilter({ address: contract });
      const blockFilter = yield* Eth.newBlockFilter();
      const pendingFilter = yield* Eth.newPendingTransactionFilter();

      const { transactionHash: hash } = yield* Contract.store(from!, contract, 1);
      const block = (yield* Eth.getBlockByNumber("latest", false))!;
      const [log] = yield* Eth.getFilterLogs(logFilter);
      assert.strictEqual(log!.transactionHash, hash);
      assert.deepStrictEqual(yield* Eth.getFilterChanges(logFilter), [log!]);
      assert.deepStrictEqual(yield* Eth.getFilterChanges(blockFilter), [block.hash!]);
      assert.deepStrictEqual(yield* Eth.getFilterChanges(pendingFilter), [hash]);
      assert.deepStrictEqual(yield* Eth.getFilterChanges(logFilter), []);

      assert.isTrue(yield* Eth.uninstallFilter(logFilter));
      assert.isFalse(yield* Eth.uninstallFilter(logFilter));
    }),
  );
});

anvil("eth: signing and sending", (it) => {
  it.effect("fills, signs and sends a transaction in steps", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const request = { from: from!, to: to!, value: 1n };
      const filled = yield* Eth.fillTransaction(request);
      assert.strictEqual(filled.tx.type, "eip1559");
      assert.strictEqual(filled.tx.nonce, 0);
      assert.strictEqual(filled.tx.gas, 21000n);

      const signed = yield* Eth.signTransaction(request);
      const hash = yield* Eth.sendRawTransaction(signed);
      assert.strictEqual((yield* Eth.getTransactionByHash(hash))?.from, from);
      assert.strictEqual((yield* mined(hash)).blockNumber, 1n);

      const sent = yield* Eth.sendTransaction(request);
      assert.strictEqual((yield* mined(sent)).blockNumber, 2n);

      const receipt = yield* Eth.sendRawTransactionSync(yield* Eth.signTransaction(request));
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.blockNumber, 3n);
    }),
  );

  it.effect("signs messages and typed data", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      assert.match(yield* Eth.sign(from!, "0xdeadbeef"), /^0x[0-9a-f]{130}$/);
      const typedData = JSON.stringify({
        types: {
          EIP712Domain: [{ name: "name", type: "string" }],
          Mail: [{ name: "contents", type: "string" }],
        },
        primaryType: "Mail",
        domain: { name: "ethect" },
        message: { contents: "hello" },
      });
      assert.match(yield* Eth.signTypedDataV4(from!, typedData), /^0x[0-9a-f]{130}$/);
    }),
  );
});

anvil(
  "eth: past Amsterdam",
  (it) => {
    it.effect("reads what a block read and wrote, and the hash of that list in its header", () =>
      Effect.gen(function* () {
        const [from] = yield* Eth.accounts();
        yield* transfer;
        const header = (yield* Eth.getHeaderByNumber("latest"))!;
        assert.match(header.blockAccessListHash!, /^0x[0-9a-f]{64}$/);

        const accessList = (yield* Eth.getBlockAccessList("latest"))!;
        const sender = accessList.find(({ address }) => address === from)!;
        // the system calls that open a block are change 0; the first transaction is change 1
        assert.deepStrictEqual(
          sender.nonceChanges.map(({ index, value }) => [index, value]),
          [[1, 1]],
        );
        assert.strictEqual(sender.balanceChanges[0]!.index, 1);
        // EIP-2935: the parent's hash, written by a system call to slot 0 of the history contract
        const [stored] = accessList.flatMap(({ storageChanges }) => storageChanges);
        assert.strictEqual(stored!.key, Contract.word(0));
        assert.deepStrictEqual(stored!.changes, [{ index: 0, value: header.parentHash }]);
        // anvil writes the slots it read as numbers: they are 32-byte words all the same
        for (const { storageReads } of accessList) {
          for (const slot of storageReads) assert.match(slot, /^0x[0-9a-f]{64}$/);
        }
      }),
    );
  },
  { args: ["--hardfork", "amsterdam"] },
);
