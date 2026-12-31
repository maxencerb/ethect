import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Log, size, slice } from "viem";
import { getL2TransactionHashes, getSourceHash, serializeTransaction } from "viem/op-stack";
import { base, mainnet, optimism, unichain } from "../../src/chains.ts";
import { Abi, Address, Erc20, Ev, Fn, Transport, Tx } from "../../src/index.ts";
import { Deposit, MintableErc20, OptimismPortal, Withdrawal } from "../../src/op-stack.ts";
import {
  GasLimitTooLow,
  OutOfGas,
  TransactionDeposited,
} from "../../src/op-stack/OptimismPortal.ts";
import { Anvil, Eth, type Receipt } from "../../src/rpc.ts";
import * as Token from "../fixtures/contracts/Token.ts";
import { Token as Minting } from "../contract/definitions.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { alice, answering, as, bob, CBETH, local, paired } from "./kit.ts";

// Deposits through the real portal and the real bridge of Base, on an anvil that stands for
// Ethereum. The anvil that stands for Base runs as a chain of the OP Stack: it takes the
// transaction a deposit becomes, runs it, and gives it a hash of its own making.

/** The hashes viem gives for the deposits of a receipt. */
const byViem = ({ logs }: Receipt.Receipt) =>
  getL2TransactionHashes({
    logs: logs as unknown as Array<Log>,
  });

/**
 * Does what the derivation of the L2 does: makes a transaction of each deposit of a receipt, by
 * the log alone, and hands its bytes to the node. The hash is the one the node gives it. Each is in
 * its block before the next one goes: two of one sender that wait together have one nonce for anvil.
 */
const derived = (receipt: Receipt.Receipt) =>
  Effect.forEach(Ev.decode(TransactionDeposited, receipt.logs), ({ from, to, opaqueData, log }) =>
    Eth.sendRawTransaction(
      serializeTransaction({
        type: "deposit",
        from,
        sourceHash: getSourceHash({
          domain: "userDeposit",
          l1BlockHash: log.blockHash,
          l1LogIndex: log.logIndex,
        }),
        isSystemTx: false,
        mint: BigInt(slice(opaqueData, 0, 32)),
        value: BigInt(slice(opaqueData, 32, 64)),
        gas: BigInt(slice(opaqueData, 64, 72)),
        data: size(opaqueData) > 73 ? slice(opaqueData, 73) : "0x",
        ...(slice(opaqueData, 72, 73) === "0x00" && { to }),
      }),
    ).pipe(Effect.tap(Chain.mined)),
  ).pipe(Transport.on(base));

const TO = "0x3d1f8c5b7a2e4960b8d7c6e5f4a39281706f5e4d" as Address.Address;

const balanceOnBase = (address: Address.Address) =>
  Eth.getBalance(address, "latest").pipe(Transport.on(base));

local(
  "ether deposited on Ethereum arrives on Base, in the transaction whose hash the receipt gives",
  Effect.gen(function* () {
    const receipt = yield* Deposit.ether(base, { to: TO, value: 10n ** 16n }).pipe(
      Tx.send,
      Transport.on(mainnet),
    );
    const deposits = Deposit.of(base, receipt);
    assert.strictEqual(deposits.chainId, base.id);
    assert.deepStrictEqual(deposits.hashes, byViem(receipt));

    // the node of Base makes the same hash of it
    assert.deepStrictEqual(deposits.hashes, yield* derived(receipt));
    const [arrived] = yield* Deposit.wait(deposits).pipe(Transport.on(base));
    assert.strictEqual(arrived!.status, "success");
    assert.strictEqual(arrived!.type, "0x7e");
    assert.strictEqual(yield* balanceOnBase(TO), 10n ** 16n);

    // what is stored is what is waited for, after a reload
    const stored = yield* Tx.fromJson(Tx.toJson(deposits));
    assert(stored._tag === "Some");
    assert.deepStrictEqual(
      yield* Deposit.wait(stored.value as Tx.Transactions).pipe(Transport.on(base)),
      [arrived!],
    );
  }),
);

local(
  "a token deposited for one that is not its pair stays in the bridge, and the wait says so",
  Effect.gen(function* () {
    const token = yield* deploy(Token).pipe(Transport.on(mainnet));
    const remoteToken = "0x00000000000000000000000000000000000000c1" as Address.Address;
    const bridge = base.opStack.l1StandardBridge;
    yield* Tx.send(Minting(token).mint(alice.address, 1_000n)).pipe(Transport.on(mainnet));

    const receipts = yield* Tx.send([
      Erc20(token).approve(bridge, 300n),
      Deposit.erc20(base, { token, remoteToken, to: TO, amount: 300n, data: "0xabcd" }),
    ]).pipe(Transport.on(mainnet));
    assert.strictEqual(yield* Erc20(token).balanceOf(bridge).pipe(Transport.on(mainnet)), 300n);
    const receipt = receipts.at(-1)!;
    const deposits = Deposit.of(base, receipt);
    assert.strictEqual(deposits.hashes.length, 1);
    assert.deepStrictEqual(deposits.hashes, byViem(receipt));
    assert.deepStrictEqual(deposits.hashes, yield* derived(receipt));

    // the transaction of Base succeeds all the same: only the messenger says that nothing came
    const failed = yield* Effect.flip(Deposit.wait(deposits).pipe(Transport.on(base)));
    assert(failed._tag === "DepositUndelivered");
    assert.deepStrictEqual(
      failed.receipts.map(({ status, transactionHash }) => ({ status, transactionHash })),
      [{ status: "success", transactionHash: deposits.hashes[0]! }],
    );
    const [log] = failed.receipts[0]!.logs;
    assert.strictEqual(log!.address, "0x4200000000000000000000000000000000000007");
    assert.strictEqual(log!.topics[1], failed.messageHash);
    assert.include(failed.message, failed.messageHash);
    assert.include(failed.message, log!.address);
  }),
);

local(
  "a token that was not given is asked for again by anyone, and the wait for the deposit succeeds then",
  Effect.gen(function* () {
    const token = yield* paired;
    const receipts = yield* Tx.send([
      Erc20(token).approve(base.opStack.l1StandardBridge, 300n),
      Deposit.erc20(base, { token, remoteToken: CBETH, to: TO, amount: 100n }),
      Deposit.erc20(base, { token, remoteToken: CBETH, to: TO, amount: 200n }),
    ]).pipe(Transport.on(mainnet));
    const [first, second] = receipts.slice(1).map((receipt) => Deposit.of(base, receipt));
    const deposits = { ...first!, hashes: [...first!.hashes, ...second!.hashes] };
    yield* Effect.gen(function* () {
      const balance = Erc20(CBETH).balanceOf(TO);
      // the token takes all the gas it is given, for a while: INVALID
      const code = yield* Eth.getCode(CBETH, "latest");
      yield* Anvil.setCode(CBETH, "0xfe");
      yield* Effect.forEach(receipts, derived);
      yield* Anvil.setCode(CBETH, code);
      const failed = yield* Effect.flip(Deposit.wait(deposits));
      assert(failed._tag === "DepositUndelivered");

      const { call, fields } = yield* Deposit.retry(failed);
      const transaction = yield* Eth.getTransactionByHash(deposits.hashes[0]!);
      assert.deepStrictEqual(fields, { gas: 2n * transaction!.gas! });
      assert.strictEqual(call.to, "0x4200000000000000000000000000000000000007");
      // a node that is not of Base does not know the transaction
      const lost = yield* Effect.flip(Deposit.retry(failed).pipe(Transport.on(mainnet)));
      assert.strictEqual(lost._tag, "TransportError");
      assert.include(lost.message, deposits.hashes[0]!);

      // with little gas the messenger succeeds, and nothing is given: why the gas is said
      const poor = yield* Tx.send(call, { fields: { gas: 200_000n } });
      assert.strictEqual(poor.status, "success");
      assert.strictEqual(yield* balance, 0n);
      assert.strictEqual((yield* Effect.flip(Deposit.wait(deposits)))._tag, "DepositUndelivered");

      yield* Tx.send(call, { fields }).pipe(Effect.provide(as(bob)));
      assert.strictEqual(yield* balance, 100n);
      // it is given once
      const twice = yield* Effect.flip(Tx.send(call, { fields }));
      assert.strictEqual(twice._tag, "TxReverted");

      // the second one is still to be asked for, and the wait says that one
      const other = yield* Effect.flip(Deposit.wait(deposits));
      assert(other._tag === "DepositUndelivered");
      assert.notStrictEqual(other.messageHash, failed.messageHash);
      const last = yield* Deposit.retry(other);
      yield* Tx.send(last.call, { fields: last.fields });
      assert.strictEqual(yield* balance, 300n);
      const arrived = yield* Deposit.wait(deposits);
      assert.deepStrictEqual(
        arrived.map(({ transactionHash }) => transactionHash),
        deposits.hashes,
      );
    }).pipe(Transport.on(base));
  }),
);

local(
  "ether sent over the bridge to who refuses it is kept by the messenger of Base, and asked for again",
  Effect.gen(function* () {
    const value = 10n ** 15n;
    const bridgeETHTo = Fn.payable("bridgeETHTo", {
      inputs: [Abi.address, Abi.uint32, Abi.bytes],
    });
    const receipt = yield* bridgeETHTo(TO, 200_000, "0x")
      .at(base.opStack.l1StandardBridge)
      .pipe(Tx.value(value), Tx.send, Transport.on(mainnet));
    const deposits = Deposit.of(base, receipt);
    yield* Effect.gen(function* () {
      const messenger = "0x4200000000000000000000000000000000000007" as Address.Address;
      const before = yield* Eth.getBalance(messenger, "latest");
      yield* Anvil.setCode(TO, "0x5f5ffd"); // it reverts whatever it is asked
      yield* derived(receipt);
      const failed = yield* Effect.flip(Deposit.wait(deposits));
      assert(failed._tag === "DepositUndelivered");
      assert.strictEqual(yield* Eth.getBalance(messenger, "latest"), before + value);
      yield* Anvil.setCode(TO, "0x");
      const { call, fields } = yield* Deposit.retry(failed);
      yield* Tx.send(call, { fields });
      assert.strictEqual(yield* Eth.getBalance(TO, "latest"), value);
      yield* Deposit.wait(deposits);
    }).pipe(Transport.on(base));
  }),
);

local(
  "a token deposited for its pair is minted on Base by the bridge",
  Effect.gen(function* () {
    const token = yield* paired;
    const receipts = yield* Tx.send([
      Erc20(token).approve(base.opStack.l1StandardBridge, 300n),
      Deposit.erc20(base, { token, remoteToken: CBETH, to: TO, amount: 300n }),
    ]).pipe(Transport.on(mainnet));
    // whichever of the receipts of the two calls it is in
    const deposits = Deposit.of(base, { logs: receipts.flatMap(({ logs }) => logs) });
    assert.deepStrictEqual(deposits.hashes, yield* derived(receipts.at(-1)!));
    const [arrived] = yield* Deposit.wait(deposits).pipe(Transport.on(base));
    assert.strictEqual(arrived!.transactionHash, deposits.hashes[0]);
    assert.strictEqual(yield* Erc20(CBETH).balanceOf(TO).pipe(Transport.on(base)), 300n);
  }),
);

local(
  "a deposit further down a list succeeds on Base, and there is none to wait for",
  Effect.gen(function* () {
    const deposit = Deposit.ether(base, { to: TO, value: 1n });
    const receipt = (yield* Tx.send([{ to: TO, value: 1n }, deposit])).at(-1)!;
    assert.strictEqual(receipt.status, "success");
    const none = yield* Effect.flip(Deposit.wait(Deposit.of(base, receipt)));
    assert(none._tag === "DepositMissing");
    assert.strictEqual(none.chainId, base.id);
  }).pipe(Transport.on(base)),
);

local(
  "on the wrong chain nothing is deposited and nothing is withdrawn: nothing is sent",
  Effect.gen(function* () {
    const { l1StandardBridge: token } = base.opStack;
    const wrong = [
      [base, Deposit.ether(base, { to: TO, value: 1n })],
      [base, Deposit.erc20(base, { token, remoteToken: CBETH, to: TO, amount: 1n })],
      [mainnet, Withdrawal.ether({ to: TO, value: 1n })],
      [mainnet, Withdrawal.erc20({ token: CBETH, to: TO, amount: 1n })],
    ] as const;
    const refusal = ([chain, call]: (typeof wrong)[number]) =>
      Effect.gen(function* () {
        const before = yield* Eth.getBalance(alice.address, "latest");
        const refused = yield* Effect.flip(Tx.send(call));
        assert(refused._tag === "TxNoContract");
        assert.strictEqual(refused.chainId, chain.id);
        assert.strictEqual(yield* Eth.getBalance(alice.address, "latest"), before);
      }).pipe(Transport.on(chain));
    // together: each asks for the code again, for a second and a half
    yield* Effect.forEach(wrong, refusal, { concurrency: "unbounded" });
  }),
);

local(
  "where the L2 has another contract at the address of the portal, its revert keeps the ether",
  Effect.gen(function* () {
    yield* Anvil.setCode(base.opStack.portal, "0x5f5ffd"); // it reverts whatever it is asked
    const before = yield* Eth.getBalance(alice.address, "latest");
    const refused = yield* Effect.flip(Tx.send(Deposit.ether(base, { to: TO, value: 1n })));
    assert(refused._tag === "TxReverted");
    assert.deepStrictEqual(refused.receipts, []);
    assert.strictEqual(yield* Eth.getBalance(alice.address, "latest"), before);
  }).pipe(Transport.on(base)),
);

local(
  "a call made on Base from Ethereum carries its data, its ether and its gas",
  Effect.gen(function* () {
    // with data, the gas is said: nothing on Ethereum can estimate it
    const receipt = yield* Tx.send([
      Deposit.ether(base, { to: TO, data: "0x12345678", gas: 60_000n, value: 7n }),
      Deposit.ether(base, { to: TO, data: "0x", gas: 21_000n }),
    ]).pipe(
      Transport.on(mainnet),
      Effect.map((receipts) => receipts[0]!),
    );
    const deposits = Deposit.of(base, receipt);
    assert.deepStrictEqual(deposits.hashes, byViem(receipt));
    assert.deepStrictEqual(deposits.hashes, yield* derived(receipt));
    yield* Deposit.wait(deposits).pipe(Transport.on(base));
    const [hash] = deposits.hashes;
    const transaction = yield* Eth.getTransactionByHash(hash!).pipe(Transport.on(base));
    assert.strictEqual(transaction!.type, "0x7e");
    assert.strictEqual(transaction!.input, "0x12345678");
    assert.strictEqual(yield* balanceOnBase(TO), 7n);
  }),
);

local(
  "a contract created from Ethereum is a deposit too, and one of another chain is none",
  Effect.gen(function* () {
    const portal = OptimismPortal(base.opStack.portal);
    // PUSH1 1 PUSH0 MSTORE PUSH1 20 PUSH0 RETURN, as creation code: some code to run
    const receipt = yield* Tx.send(
      portal.depositTransaction(Address.zero, 0n, 200_000n, true, "0x60015f5260205ff3"),
    ).pipe(Transport.on(mainnet));
    const deposits = Deposit.of(base, receipt);
    assert.deepStrictEqual(deposits.hashes, byViem(receipt));
    assert.deepStrictEqual(deposits.hashes, yield* derived(receipt));
    for (const other of [optimism, unichain]) {
      assert.deepStrictEqual(Deposit.of(other, receipt).hashes, []);
    }
  }),
);

local(
  "what the portal refuses fails with its own error, before anything is sent",
  Effect.gen(function* () {
    const refused = yield* Deposit.ether(base, { to: TO, data: "0x1234", gas: 21_000n }).pipe(
      Tx.send,
      Transport.on(mainnet),
      Effect.flip,
    );
    assert(refused._tag === "TxReverted");
    assert.instanceOf(refused.reason, GasLimitTooLow);
    // more than the portal sells in one block of Ethereum
    const tooMuch = yield* Deposit.ether(base, { to: TO, value: 1n, gas: 30_000_000n }).pipe(
      Tx.send,
      Transport.on(mainnet),
      Effect.flip,
    );
    assert(tooMuch._tag === "TxReverted");
    assert.instanceOf(tooMuch.reason, OutOfGas);
  }),
);

local(
  "an ERC-20 token of Base says which token of Ethereum it stands for",
  Effect.gen(function* () {
    const { remoteToken, bridge } = yield* Effect.all({
      remoteToken: MintableErc20(CBETH).remoteToken(),
      bridge: MintableErc20(CBETH).bridge(),
    }).pipe(Transport.on(base));
    assert.strictEqual(remoteToken, "0xbe9895146f7af43049ca1c1ae358b0541ea49704");
    assert.strictEqual(bridge, "0x4200000000000000000000000000000000000010");

    // the first tokens of the stack say the same as `l1Token()` and `l2Bridge()`, and no more
    const old = "0x00000000000000000000000000000000000000d1" as Address.Address;
    const code = answering({ "0xc01e1bd6": BigInt(TO), "0xae1f6aaf": BigInt(bridge) });
    yield* Anvil.setCode(old, code).pipe(Transport.on(base));
    const said = yield* Effect.all({
      remoteToken: MintableErc20(old).remoteToken(),
      bridge: MintableErc20(old).bridge(),
    }).pipe(Transport.on(base));
    assert.deepStrictEqual(said, { remoteToken: TO, bridge });
  }),
);
