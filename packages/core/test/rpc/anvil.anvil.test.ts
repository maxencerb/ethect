import { assert } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { Address, Hex } from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Contract from "../harness/contract.ts";
import * as Transports from "../harness/transports.ts";

const ether = 10n ** 18n;

/** An account the node holds no key for. */
const stranger = Address.make("0x00000000000000000000000000000000000000aa");

/** An address as a 32-byte word of calldata. */
const padded = (address: Address.Address): Hex.Hex => `0x${address.slice(2).padStart(64, "0")}`;

/** What an effect is refused with. */
const refusal = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error.message);

anvil("anvil: accounts", (it) => {
  it.effect("sends from an account without its key", () =>
    Effect.gen(function* () {
      const [to] = yield* Eth.accounts();
      const from = yield* stranger;
      const request = { from, to: to!, value: 1n };
      const sender = (hash: Hex.Hex) =>
        Effect.map(Eth.getTransactionByHash(hash), (transaction) => transaction?.from);
      yield* Anvil.setBalance(from, ether);
      assert.match(yield* refusal(Eth.sendTransaction(request)), /No Signer available/);

      yield* Anvil.impersonateAccount(from);
      assert.strictEqual(yield* sender(yield* Eth.sendTransaction(request)), from);
      yield* Anvil.stopImpersonatingAccount(from);
      assert.match(yield* refusal(Eth.sendTransaction(request)), /No Signer available/);

      yield* Anvil.autoImpersonateAccount(true);
      assert.strictEqual(yield* sender(yield* Eth.sendTransaction(request)), from);
      yield* Anvil.autoImpersonateAccount(false);
      assert.match(yield* refusal(Eth.sendTransaction(request)), /No Signer available/);

      assert.strictEqual(yield* sender(yield* Anvil.sendUnsignedTransaction(request)), from);
      // counted with the pending ones: the last may not be mined yet
      assert.strictEqual(yield* Eth.getTransactionCount(from, "pending"), 3);
    }),
  );

  it.effect("makes ecrecover answer an address for a signature", () =>
    Effect.gen(function* () {
      const signer = yield* stranger;
      // the precompile reads a hash then v, r and s; a signature is r, s then v
      const recover = Eth.call({
        to: yield* Address.make("0x0000000000000000000000000000000000000001"),
        data: `0x${"22".repeat(32)}${"11".padStart(64, "0")}${"11".repeat(64)}`,
      });
      assert.strictEqual(yield* recover, "0x");
      yield* Anvil.impersonateSignature([`0x${"11".repeat(65)}`, signer]);
      assert.strictEqual(yield* recover, padded(signer));
    }),
  );
});

anvil("anvil: state", (it) => {
  it.effect("sets balances, nonces, code and storage", () =>
    Effect.gen(function* () {
      const account = yield* stranger;
      yield* Anvil.setBalance(account, ether);
      assert.strictEqual(yield* Eth.getBalance(account), ether);
      yield* Anvil.addBalance(account, 1n);
      assert.strictEqual(yield* Eth.getBalance(account), ether + 1n);

      yield* Anvil.setNonce(account, 7);
      assert.strictEqual(yield* Eth.getTransactionCount(account), 7);
      yield* Anvil.setCode(account, "0x6001");
      assert.strictEqual(yield* Eth.getCode(account), "0x6001");
      assert.isTrue(yield* Anvil.setStorageAt(account, "0x1", Contract.word(7)));
      assert.strictEqual(yield* Eth.getStorageAt(account, "0x1"), Contract.word(7));
    }),
  );

  it.effect("deals ERC-20 balances and allowances", () =>
    Effect.gen(function* () {
      const [owner, spender] = yield* Eth.accounts();
      const token = yield* stranger;
      // A token reduced to what anvil looks for: any call returns the storage
      // slot at the hash of its arguments.
      //
      //   PUSH1 4 CALLDATASIZE SUB DUP1        ; size = calldatasize - 4
      //   PUSH1 4 PUSH0 CALLDATACOPY           ; memory[0..size] = arguments
      //   PUSH0 KECCAK256 SLOAD                ; storage[keccak256(arguments)]
      //   PUSH0 MSTORE PUSH1 32 PUSH0 RETURN
      yield* Anvil.setCode(token, "0x600436038060045f375f20545f5260205ff3");
      const balanceOf = Eth.call({ to: token, data: Hex.concat(["0x70a08231", padded(owner!)]) });
      const allowance = Eth.call({
        to: token,
        data: Hex.concat(["0xdd62ed3e", padded(owner!), padded(spender!)]),
      });

      yield* Anvil.dealERC20(owner!, token, 5n);
      assert.strictEqual(yield* balanceOf, Contract.word(5));
      yield* Anvil.setERC20Balance(owner!, token, 6n);
      assert.strictEqual(yield* balanceOf, Contract.word(6));
      yield* Anvil.setERC20Allowance(owner!, spender!, token, 7n);
      assert.strictEqual(yield* allowance, Contract.word(7));
    }),
  );
});

anvil("anvil: chain", (it) => {
  it.effect("sets the chain id, the coinbase and the next block's fields", () =>
    Effect.gen(function* () {
      const coinbase = yield* stranger;
      yield* Anvil.setChainId(1337);
      assert.strictEqual(yield* Eth.chainId(), 1337);
      yield* Anvil.setCoinbase(coinbase);
      assert.strictEqual(yield* Eth.coinbase(), coinbase);

      assert.isTrue(yield* Anvil.setBlockGasLimit(20_000_000n));
      yield* Anvil.setNextBlockBaseFeePerGas(2_000_000_000n);
      yield* Anvil.setNextBlockPrevRandao(Contract.word(1));
      yield* Anvil.setNextBlockParentBeaconBlockRoot(Contract.word(2));
      yield* Anvil.mine();
      const block = (yield* Eth.getBlockByNumber("latest", false))!;
      assert.strictEqual(block.miner, coinbase);
      assert.strictEqual(block.gasLimit, 20_000_000n);
      assert.strictEqual(block.baseFeePerGas, 2_000_000_000n);
      assert.strictEqual(block.mixHash, Contract.word(1));
      assert.strictEqual(block.parentBeaconBlockRoot, Contract.word(2));

      // a minimum gas price is a setting of chains without a base fee
      assert.match(yield* refusal(Anvil.setMinGasPrice(1n)), /EIP-1559 is active/);
    }),
  );
});

anvil("anvil: mining", (it) => {
  it.effect("mines per transaction, on a timer or on request", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const transfer = Eth.sendTransaction({ from: from!, to: to!, value: 1n });
      assert.isTrue(yield* Anvil.getAutomine());
      assert.isNull(yield* Anvil.getIntervalMining());
      yield* Anvil.setIntervalMining(60);
      assert.strictEqual(yield* Anvil.getIntervalMining(), 60);
      assert.isFalse(yield* Anvil.getAutomine());
      yield* Anvil.setIntervalMining(0);
      assert.isNull(yield* Anvil.getIntervalMining());

      yield* transfer;
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
      yield* Anvil.mine();
      assert.strictEqual((yield* Eth.getBlockByNumber(1n, false))?.transactions.length, 1);

      yield* Anvil.setAutomine(true);
      assert.isTrue(yield* Anvil.getAutomine());
      assert.isFalse(yield* Anvil.getMiningPaused());
      yield* Anvil.setMiningPaused(true);
      assert.isTrue(yield* Anvil.getMiningPaused());
      yield* transfer;
      assert.strictEqual(yield* Eth.blockNumber(), 1n);
      yield* Anvil.mine();
      assert.strictEqual((yield* Eth.getBlockByNumber(2n, false))?.transactions.length, 1);
      yield* Anvil.setMiningPaused(false);
      assert.isFalse(yield* Anvil.getMiningPaused());
    }),
  );

  it.effect("mines several blocks, and returns them in detail", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      yield* Anvil.mine(3);
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      yield* Anvil.mine(2, 10);
      const [fourth, fifth] = yield* Effect.all([
        Eth.getBlockByNumber(4n, false),
        Eth.getBlockByNumber(5n, false),
      ]);
      assert.strictEqual(fifth!.timestamp - fourth!.timestamp, 10n);

      const timestamp = fifth!.timestamp + 100n;
      const mined = yield* Anvil.mineDetailed({ timestamp, blocks: 2 });
      assert.deepStrictEqual(
        mined.map((block) => block.number),
        [6n, 7n],
      );
      assert.strictEqual(mined[0]!.timestamp, timestamp);

      const contract = yield* Contract.deploy(from!);
      yield* Anvil.setAutomine(false);
      // gas is given: the node cannot estimate a call that reverts
      const call = { from: from!, to: contract, gas: 100_000n };
      const reverted = yield* Eth.sendTransaction(call);
      const stored = yield* Eth.sendTransaction({ ...call, data: Contract.word(7) });
      const [block] = yield* Anvil.mineDetailed();
      const [first, second] = block!.transactions;
      assert.strictEqual(first!.hash, reverted);
      assert.strictEqual(first!.output, Contract.revertData);
      assert.strictEqual(first!.revertReason, `custom error ${Contract.revertData}`);
      assert.strictEqual(second!.hash, stored);
      assert.strictEqual(second!.output, Contract.word(7));
      assert.isUndefined(second!.revertReason);
    }),
  );

  it.effect("drops transactions from the pool", () =>
    Effect.gen(function* () {
      const [first, second, third] = yield* Eth.accounts();
      const pending = Effect.map(Txpool.status(), (status) => status.pending);
      yield* Anvil.setAutomine(false);
      const hash = yield* Eth.sendTransaction({ from: first!, to: second!, value: 1n });
      yield* Eth.sendTransaction({ from: second!, to: first!, value: 1n });
      yield* Eth.sendTransaction({ from: third!, to: first!, value: 1n });
      assert.strictEqual(yield* pending, 3);

      assert.strictEqual(yield* Anvil.dropTransaction(hash), hash);
      assert.isNull(yield* Anvil.dropTransaction(hash));
      assert.strictEqual(yield* pending, 2);
      yield* Anvil.removePoolTransactions(second!);
      assert.strictEqual(yield* pending, 1);
      yield* Anvil.dropAllTransactions();
      assert.strictEqual(yield* pending, 0);
    }),
  );
});

anvil("anvil: time", (it) => {
  it.effect("reads and moves the clock", () =>
    Effect.gen(function* () {
      const timestamp = Effect.map(Eth.getBlockByNumber("latest", false), (b) => b!.timestamp);
      const genesis = yield* timestamp;
      assert.strictEqual(yield* Anvil.getGenesisTime(), genesis);
      const installed = yield* Anvil.getLastBlockWallTime();
      assert.isAtLeast(installed, Number(genesis) * 1000);

      // The whole offset of the node's clock: one second less when a second ended between the
      // two times anvil read the time as it started, for its first block and for its clock.
      assert.oneOf(yield* Anvil.increaseTime(3600), [3599, 3600]);
      yield* Anvil.mine();
      assert.isTrue((yield* timestamp) >= genesis + 3600n);
      assert.isAtLeast(yield* Anvil.getLastBlockWallTime(), installed);

      yield* Anvil.setNextBlockTimestamp(2_000_000_000n);
      yield* Anvil.mine();
      assert.strictEqual(yield* timestamp, 2_000_000_000n);

      yield* Anvil.setBlockTimestampInterval(10);
      yield* Anvil.mine(2);
      assert.strictEqual(yield* timestamp, 2_000_000_020n);
      assert.isTrue(yield* Anvil.removeBlockTimestampInterval());
      assert.isFalse(yield* Anvil.removeBlockTimestampInterval());

      // the clock stands at the latest block: this moves it a thousand seconds on
      assert.isAtLeast(yield* Anvil.setTime(2_000_001_020n), 999);
      yield* Anvil.mine();
      // the clock goes on from there: a second can end before the block is mined
      assert.oneOf(yield* timestamp, [2_000_001_020n, 2_000_001_021n]);
      // a timestamp this large is read as milliseconds
      yield* Anvil.setTime(3_000_000_000_000n);
      yield* Anvil.mine();
      assert.oneOf(yield* timestamp, [3_000_000_000n, 3_000_000_001n]);
    }),
  );
});

anvil("anvil: history", (it) => {
  it.effect("snapshots the chain and reverts to it", () =>
    Effect.gen(function* () {
      const account = yield* stranger;
      const genesis = (yield* Eth.getBlockByNumber(0n, false))!;
      const first = yield* Anvil.snapshot();
      yield* Anvil.setBalance(account, ether);
      yield* Anvil.mine();
      const second = yield* Anvil.snapshot();
      assert.deepStrictEqual((yield* Anvil.metadata()).snapshots[first], [0n, genesis.hash!]);

      assert.isTrue(yield* Anvil.revert(first));
      assert.strictEqual(yield* Eth.getBalance(account), 0n);
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
      // reverting spends the snapshot and those taken after it
      assert.isFalse(yield* Anvil.revert(first));
      assert.isFalse(yield* Anvil.revert(second));
      assert.deepStrictEqual((yield* Anvil.metadata()).snapshots, {});
    }),
  );

  it.effect("dumps the state and loads it back", () =>
    Effect.gen(function* () {
      const account = yield* stranger;
      yield* Anvil.setBalance(account, 5n);
      yield* Anvil.mine();
      const state = yield* Anvil.dumpState();
      const history = yield* Anvil.dumpState(true);
      assert.notStrictEqual(history, state);

      yield* Anvil.setBalance(account, 6n);
      assert.isTrue(yield* Anvil.loadState(state));
      assert.strictEqual(yield* Eth.getBalance(account), 5n);
      yield* Anvil.setBalance(account, 6n);
      assert.isTrue(yield* Anvil.loadState(history));
      assert.strictEqual(yield* Eth.getBalance(account), 5n);
      assert.match(yield* refusal(Anvil.loadState("0x1234")), /Failed to decode state/);
    }),
  );

  it.effect("rolls blocks back and replaces them", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      const transactions = (number: bigint) =>
        Effect.map(Eth.getBlockByNumber(number, true), (block) =>
          block!.transactions.map((transaction) => transaction.from),
        );
      yield* Anvil.mine(5);
      yield* Anvil.rollback();
      assert.strictEqual(yield* Eth.blockNumber(), 4n);
      yield* Anvil.rollback(2);
      assert.strictEqual(yield* Eth.blockNumber(), 2n);

      yield* Anvil.mine(2);
      const replaced = (yield* Eth.getBlockByNumber(4n, false))!;
      const signed = yield* Eth.signTransaction({ from: to!, to: from!, value: 1n });
      yield* Anvil.reorg(2, [
        [{ from: from!, to: to!, value: 1n }, 0],
        [signed, 1],
      ]);
      assert.strictEqual(yield* Eth.blockNumber(), 4n);
      assert.notStrictEqual((yield* Eth.getBlockByNumber(4n, false))!.hash, replaced.hash);
      assert.deepStrictEqual(yield* transactions(3n), [from!]);
      assert.deepStrictEqual(yield* transactions(4n), [to!]);
    }),
  );
});

// A second anvil with a connection of its own, to fork from. Without `fresh`
// the layer is the one the test already built: the node it runs against.
const Upstream = Layer.fresh(Layer.provideMerge(Transports.all.http, Transports.Node));

anvil("anvil: node", (it) => {
  it.effect("describes the node", () =>
    Effect.gen(function* () {
      yield* Anvil.mine();
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const info = yield* Anvil.nodeInfo();
      assert.strictEqual(info.currentBlockNumber, 1n);
      assert.strictEqual(info.currentBlockHash, head.hash);
      assert.strictEqual(info.currentBlockTimestamp, head.timestamp);
      assert.strictEqual(info.transactionOrder, "fees");
      assert.strictEqual(info.network, "ethereum");
      assert.isNotEmpty(info.hardFork);
      assert.strictEqual(info.environment.chainId, 31337);
      assert.strictEqual(info.environment.gasLimit, head.gasLimit);
      assert.strictEqual(info.environment.gasPrice, yield* Eth.gasPrice());
      assert.strictEqual(info.environment.baseFee, yield* Eth.baseFee());
      assert.deepStrictEqual(info.forkConfig, {
        forkUrl: null,
        forkBlockNumber: null,
        forkRetryBackoff: null,
      });
      assert.isAbove(info.blobParams!.maxBlobCount, 0);

      const metadata = yield* Anvil.metadata();
      assert.match(metadata.clientVersion, /^anvil\/v\d/);
      assert.match(metadata.clientSemver!, /^\d+\.\d+\.\d+/);
      assert.match(metadata.clientCommitSha!, /^[0-9a-f]{40}$/);
      assert.strictEqual(metadata.chainId, 31337);
      assert.strictEqual(metadata.latestBlockNumber, 1n);
      assert.strictEqual(metadata.latestBlockHash, head.hash);
      assert.isNull(metadata.forkedNetwork);

      // what the node prints cannot be seen from here: both are only accepted
      yield* Anvil.setLoggingEnabled(false);
      yield* Anvil.setLoggingEnabled(true);
    }),
  );

  it.effect("forks another node, and stops", () =>
    Effect.gen(function* () {
      const account = yield* stranger;
      const upstream = yield* Layer.build(Upstream);
      const { httpUrl } = Context.get(upstream, AnvilNode.AnvilNode);
      const forked = yield* Effect.gen(function* () {
        yield* Anvil.setBalance(account, 5n);
        yield* Anvil.mine(3);
        return (yield* Eth.getBlockByNumber(2n, false))!;
      }).pipe(Effect.provide(upstream));

      yield* Anvil.setRpcUrl(httpUrl);
      yield* Anvil.reset({ blockNumber: 2n });
      assert.strictEqual(yield* Eth.blockNumber(), 2n);
      assert.strictEqual(yield* Eth.getBalance(account), 5n);
      assert.deepStrictEqual((yield* Anvil.nodeInfo()).forkConfig, {
        forkUrl: `${httpUrl}/`,
        forkBlockNumber: 2n,
        forkRetryBackoff: 1000,
      });
      assert.deepStrictEqual((yield* Anvil.metadata()).forkedNetwork, {
        chainId: 31337,
        forkBlockNumber: 2n,
        forkBlockHash: forked.hash!,
      });

      yield* Anvil.reset({ jsonRpcUrl: httpUrl });
      assert.strictEqual(yield* Eth.blockNumber(), 3n);
      yield* Anvil.reset();
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
      assert.strictEqual(yield* Eth.getBalance(account), 0n);
      assert.isNull((yield* Anvil.metadata()).forkedNetwork);
    }),
  );
});

anvil("anvil: blobs", (it) => {
  it.effect("keeps the blobs of a transaction", () =>
    Effect.gen(function* () {
      const [from, to] = yield* Eth.accounts();
      // the one blob that needs no KZG library: all zeros, whose commitment
      // and proof are both the point at infinity
      const blob: Hex.Hex = `0x${"00".repeat(131072)}`;
      const infinity: Hex.Hex = `0xc0${"00".repeat(47)}`;
      const { transactionHash: hash } = yield* Eth.sendTransactionSync({
        from: from!,
        to: to!,
        blobs: [blob],
        commitments: [infinity],
        proofs: [infinity],
      });
      const transaction = (yield* Eth.getTransactionByHash(hash))!;
      assert.strictEqual(transaction.type, "eip4844");
      const [versionedHash] = transaction.type === "eip4844" ? transaction.blobVersionedHashes : [];

      assert.deepStrictEqual(yield* Anvil.getBlobsByTransactionHash(hash), [blob]);
      assert.strictEqual(yield* Anvil.getBlobByHash(versionedHash!), blob);
      assert.isNull(yield* Anvil.getBlobsByTransactionHash(versionedHash!));
      assert.isNull(yield* Anvil.getBlobByHash(hash));
    }),
  );
});
