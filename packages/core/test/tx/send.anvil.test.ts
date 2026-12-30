import { assert } from "@effect/vitest";
import { Effect, Fiber, Result, Schedule } from "effect";
import { Abi, type Address, Call, Err, Fn, Revert, RpcError, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit, Probe, Token, Vault } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice } from "../signer/local/kit.ts";
import { aLook, CAP, quickly, sendNow, setup } from "./kit.ts";

/** A user who says no to the requests given, and yes to the rest. Every prompt is kept. */
const user = (...refused: ReadonlyArray<string>) => {
  const prompts: Array<string> = [];
  return {
    prompts,
    approve: ({ method }: { readonly method: string }) =>
      Effect.sync(() => {
        prompts.push(method);
        return !refused.includes(method);
      }),
  };
};

/** A wallet of the node's first account, and the signer over it. */
const wallet = (options: Omit<TestWallet.Options, "accounts">) =>
  Effect.gen(function* () {
    const [alice] = yield* Eth.accounts();
    const made = yield* TestWallet.make({ accounts: [alice!], permitted: true, ...options });
    return { made, sign: Effect.provide(Signer.wallet(made.provider)) };
  });

/** An approval and a deposit of as much: the second call needs the first. */
const depositing = (assets = 40n) =>
  Effect.map(setup, (kit) => ({
    ...kit,
    calls: [
      { to: kit.token, data: Token.approve(kit.vault, assets) },
      { to: kit.vault, data: Vault.deposit(assets, kit.alice) },
    ] as const,
  }));

/** Mines a block every 30 ms beside the test, on a node that mines none by itself. */
const mining = Effect.gen(function* () {
  yield* Chain.automine(false);
  yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
});

anvil("Tx.send: one call", (it) => {
  it.effect("gives its receipt, once it is in a block", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const receipt = yield* Tx.send({ to: token, data: Token.transfer(bob, 10n) });
      assert.isFalse(Array.isArray(receipt));
      assert.deepStrictEqual([receipt.status, receipt.from], ["success", alice]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 10n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("a list of one call gives a list of one receipt, and no call gives none", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const receipts = yield* Tx.send([{ to: token, data: Token.transfer(bob, 10n) }]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.deepStrictEqual(yield* Tx.send([]), []);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("ether: a plain transfer, as another account, as deep as asked", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* setup;
      const before = yield* Eth.getBalance(alice, "latest");
      const sent = yield* Eth.getTransactionCount(bob, "latest");
      const sending = yield* Effect.forkChild(
        Tx.send({ to: alice, value: 7n }, { from: bob, confirmations: 2 }),
      );
      // The transfer is in its block before the look: on a slow machine it would otherwise
      // reach the node after the block mined below, and wait for one that never comes.
      yield* Effect.repeat(Eth.getTransactionCount(bob, "latest"), {
        until: (count) => count > sent,
        schedule: Schedule.spaced("5 millis"),
      });
      yield* aLook;
      assert.isUndefined(sending.pollUnsafe());
      yield* Chain.mine();
      const receipt = yield* Fiber.join(sending);
      assert.strictEqual(receipt.from, bob);
      assert.strictEqual(yield* Eth.getBalance(alice, "latest"), before + 7n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("a refusal is SignerRejected, and nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const { prompts, approve } = user("eth_sendTransaction");
      const { sign } = yield* wallet({ approve });
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const error = yield* Tx.send({ to: token, data: Token.transfer(bob, 10n) }).pipe(
        Effect.flip,
        sign,
      );
      assert.instanceOf(error, Signer.Rejected);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction"]);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
    }).pipe(quickly),
  );

  it.effect("fails with the typed error of the call, caught by its tag", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
      const max = yield* Tx.send({ to: vault, data: Vault.deposit(CAP + 1n, alice) }).pipe(
        Effect.as(undefined),
        Effect.catchTag("TxReverted", (error) =>
          Effect.succeed(
            error.reason._tag === "ERC4626ExceededMaxDeposit" ? error.reason.max : undefined,
          ),
        ),
      );
      assert.strictEqual(max, CAP);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("an optional capability the wallet lacks is left out: a plain transaction", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const { prompts, approve } = user();
      const { made, sign } = yield* wallet({ approve });
      const receipt = yield* Tx.send(
        { to: token, data: Token.transfer(bob, 10n) },
        {
          capabilities: { paymasterService: { url: "https://paymaster.example", optional: true } },
        },
      ).pipe(sign);
      assert.strictEqual(receipt.status, "success");
      assert.deepStrictEqual(prompts, ["eth_sendTransaction"]);
      // the wallet was asked what it has, and not for a batch
      const asked = (yield* made.requests).map((request) => request.method);
      assert.include(asked, "wallet_getCapabilities");
      assert.notInclude(asked, "wallet_sendCalls");
    }).pipe(quickly),
  );

  it.effect(
    "a capability that is not optional is asked for, and a wallet that lacks it refuses",
    () =>
      Effect.gen(function* () {
        const { bob, token } = yield* setup;
        const { sign } = yield* wallet({});
        const error = yield* Tx.send(
          { to: token, data: Token.transfer(bob, 10n) },
          {
            capabilities: { paymasterService: { url: "https://paymaster.example" } },
          },
        ).pipe(Effect.flip, sign);
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason._tag, "Capability");
      }).pipe(quickly),
  );
});

anvil("Tx.send: each shape of call", (it) => {
  /** The ether an account holds now. */
  const etherOf = (account: Address.Address) => Call.balance(account);

  it.effect("a payable function: the value goes with the call", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const receipt = yield* Tx.send({ to: probe, data: Probe.pay(), value: 5n });
      assert.strictEqual(receipt.status, "success");
      const sent = yield* Eth.getTransactionByHash(receipt.transactionHash);
      assert.deepStrictEqual([sent?.to, sent?.value], [probe, 5n]);
      assert.strictEqual(yield* etherOf(probe), 5n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("raw bytes, with ether: sent as they are", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const data = yield* Fn.encodeCall(Probe.pay());
      const receipt = yield* Tx.send({ to: probe, data, value: 3n });
      const sent = yield* Eth.getTransactionByHash(receipt.transactionHash);
      assert.deepStrictEqual([sent?.input, sent?.value], [data, 3n]);
      assert.strictEqual(yield* etherOf(probe), 3n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("no address: the bytes are the code of a deployment", () =>
    Effect.gen(function* () {
      const receipt = yield* Tx.send({ data: TokenCode.creation });
      assert.strictEqual(receipt.status, "success");
      assert.isNull(receipt.to);
      const token = receipt.contractAddress!;
      assert.strictEqual(yield* Eth.getCode(token, "latest"), TokenCode.runtime);
      const me = receipt.from;
      yield* Tx.send({ to: token, data: Token.mint(me, 7n) });
      assert.strictEqual(yield* Token(token).balanceOf(me), 7n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("a list of every shape: one receipt each, in order", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const probe = yield* deploy(ProbeCode);
      const before = yield* etherOf(bob);
      const receipts = yield* Tx.send([
        { to: token, data: Token.transfer(bob, 10n) },
        { to: probe, data: Probe.pay(), value: 5n },
        { to: probe, data: yield* Fn.encodeCall(Probe.set(9n)) },
        { to: bob, value: 1n },
        { data: ProbeCode.creation },
      ]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success", "success", "success", "success"],
      );
      assert.isDefined(receipts[4]?.contractAddress);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 10n);
      assert.strictEqual(yield* etherOf(probe), 5n);
      assert.strictEqual(yield* Probe(probe).value(), 9n);
      assert.strictEqual(yield* etherOf(bob), before + 1n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("raw bytes declare no error: the vault's reads as data nothing matches", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
      const deposit = Vault.deposit(CAP + 1n, alice);
      // the function's data: the vault's own error, typed
      const typed = yield* Effect.flip(Tx.send({ to: vault, data: deposit }));
      assert.instanceOf(typed, Tx.Reverted);
      assert.instanceOf(typed.reason, ExceededMaxDeposit);
      // the same call as bytes: a plain revert, with the data the vault gave
      const raw = yield* Effect.flip(Tx.send({ to: vault, data: yield* Fn.encodeCall(deposit) }));
      assert.instanceOf(raw, Tx.Reverted);
      assert.instanceOf(raw.reason, Revert.Unknown);
      assert.strictEqual(raw.reason.selector, ExceededMaxDeposit.selector);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );
});

anvil("Tx.send: `onSigned`, with several calls", (it) => {
  const heardBy = Effect.fnUntraced(function* (signer: typeof Alice, failsAt?: number) {
    const { bob } = yield* setup;
    yield* deployed;
    const pay = { to: bob, value: 1n };
    const heard: Array<number> = [];
    const sent = yield* Tx.send([pay, { data: ProbeCode.creation }, pay, pay], {
      onSigned: (_, { call, kind }) => {
        assert.strictEqual(kind, "send");
        heard.push(call);
        return call === failsAt ? Effect.fail("disk full") : Effect.void;
      },
    }).pipe(Effect.result, Effect.provide(signer));
    return { heard, sent };
  });

  it.effect("the place of each call is that in the whole list", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* heardBy(Alice)).heard, [0, 1, 2, 3]);
      // the last two are one transaction, which is said by the first of them
      assert.deepStrictEqual((yield* heardBy(Batching)).heard, [0, 1, 2]);
    }).pipe(quickly),
  );

  it.effect("what it failed with is in the cause, once others went out", () =>
    Effect.gen(function* () {
      const { heard, sent } = yield* heardBy(Alice, 2);
      assert.deepStrictEqual(heard, [0, 1, 2]);
      assert(Result.isFailure(sent) && sent.failure instanceof Tx.Partial);
      const { failedAt, cause } = sent.failure;
      assert.strictEqual(failedAt, 2);
      assert(cause._tag === "SignerError" && cause.cause?._tag === "UnknownError");
      assert.strictEqual(cause.cause.cause, "disk full");
    }).pipe(quickly),
  );
});

anvil("Tx.send: several calls, on a wallet", (it) => {
  it.effect("that batches: one prompt, and one receipt for them all", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "supported", approve });
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["wallet_sendCalls"]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(quickly),
  );

  it.effect("that does not: one prompt each, each mined before the next is signed", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "unsupported", approve });
      // Sent together, both would be in the same block: no block is mined between two requests.
      yield* mining;
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      assert.isBelow(Number(receipts[0]!.blockNumber), Number(receipts[1]!.blockNumber));
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(quickly),
  );

  it.effect("with no EIP-5792 at all: the same, and it is never asked for a batch", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user();
      const { made, sign } = yield* wallet({ atomic: "none", approve });
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      assert.strictEqual(receipts.length, 2);
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
      assert.notInclude(
        (yield* made.requests).map((request) => request.method),
        "wallet_sendCalls",
      );
    }).pipe(quickly),
  );

  it.effect("whose user declines the upgrade: the calls still go, one by one", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const { prompts, approve } = user("upgrade");
      const { sign } = yield* wallet({ atomic: "ready", approve });
      const receipts = yield* Tx.send(calls).pipe(sign);
      assert.deepStrictEqual(prompts, ["upgrade", "eth_sendTransaction", "eth_sendTransaction"]);
      assert.strictEqual(receipts.length, 2);
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(quickly),
  );

  it.effect("whose user declines the upgrade, when all or nothing was asked: it fails", () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user("upgrade");
      const { sign } = yield* wallet({ atomic: "ready", approve });
      const error = yield* Tx.send(calls, { batch: "atomic" }).pipe(Effect.flip, sign);
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason._tag, "UpgradeRejected");
      assert.deepStrictEqual(prompts, ["upgrade"]);
    }).pipe(quickly),
  );

  it.effect('batch: "atomic" on one that does not batch fails before any prompt', () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "unsupported", approve });
      const error = yield* Tx.send(calls, { batch: "atomic" }).pipe(Effect.flip, sign);
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason._tag, "Atomic");
      assert.deepStrictEqual(prompts, []);
    }).pipe(quickly),
  );

  it.effect('batch: "never" on one that batches: one prompt per call', () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "supported", approve });
      const receipts = yield* Tx.send(calls, { batch: "never" }).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      assert.strictEqual(receipts.length, 2);
    }).pipe(quickly),
  );

  it.effect("transaction fields have no place in a batch: the calls go one by one, with them", () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const { prompts, approve } = user();
      const { sign } = yield* wallet({ atomic: "supported", approve });
      const receipts = yield* Tx.send(calls, { fields: { gas: 300_000n } }).pipe(sign);
      assert.deepStrictEqual(prompts, ["eth_sendTransaction", "eth_sendTransaction"]);
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction?.gas),
        [300_000n, 300_000n],
      );
    }).pipe(quickly),
  );

  it.effect(
    "a refusal of the second signature is Tx.Partial: the first call, and its receipt",
    () =>
      Effect.gen(function* () {
        const { alice, token, vault, calls } = yield* depositing();
        let asked = 0;
        const { sign } = yield* wallet({
          atomic: "unsupported",
          approve: () => Effect.sync(() => ++asked < 2),
        });
        const error = yield* Tx.send(calls).pipe(Effect.flip, sign);
        assert.instanceOf(error, Tx.Partial);
        assert.instanceOf(error.cause, Signer.Rejected);
        assert.strictEqual(error.failedAt, 1);
        assert.match(error.message, /^1 call went out, and the second did not: /);
        const hashes = error.receipts.map(({ transactionHash }) => transactionHash);
        assert.strictEqual(hashes.length, 1);
        assert.deepStrictEqual(error.sent.hashes, hashes);
        assert.deepStrictEqual(yield* Tx.wait(error.sent), error.receipts);
        assert.strictEqual(yield* Token(token).allowance(alice, vault), 40n);
        assert.strictEqual(yield* Vault(vault).balanceOf(alice), 0n);
      }).pipe(quickly),
  );
});

anvil("Tx.send: several calls, with a local key", (it) => {
  it.effect("are sent together, at nonces in a row: one receipt each", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, vault, calls } = yield* depositing();
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      // No block is mined until both are in the pool: the second is not held back for the
      // first. A block every 30 ms beside the send would hold both only on a machine that
      // sends them within one.
      yield* Chain.automine(false);
      const sending = yield* Effect.forkChild(Tx.send(calls).pipe(requests.provide));
      yield* Effect.repeat(Txpool.status(), {
        until: ({ pending }) => pending >= 2,
        schedule: Schedule.spaced("5 millis"),
      });
      yield* mining;
      const receipts = yield* Fiber.join(sending);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction?.nonce),
        [nonce, nonce + 1],
      );
      assert.strictEqual(receipts[0]!.blockNumber, receipts[1]!.blockNumber);
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
      // their gas was measured in one request, since the second depends on the first
      assert.strictEqual(requests.count("eth_simulateV1"), 1);
      assert.strictEqual(requests.count("eth_estimateGas"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("on a node that cannot measure them together: one by one, each mined first", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, vault, calls } = yield* depositing();
      yield* mining;
      const receipts = yield* Tx.send(calls).pipe(
        requests.provide,
        Refusing.over({ methods: ["eth_simulateV1"] }),
      );
      assert.strictEqual(receipts.length, 2);
      assert.isBelow(Number(receipts[0]!.blockNumber), Number(receipts[1]!.blockNumber));
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
      assert.strictEqual(requests.count("eth_simulateV1"), 1);
      assert.strictEqual(requests.count("eth_estimateGas"), 2);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("are sent one by one when the signer takes them, and not together", () =>
    Effect.gen(function* () {
      const { calls } = yield* depositing();
      const [pay] = calls;
      const apart = ["Atomic", "UpgradeRejected", "Gas"] as const;
      // any other is about a call or its fields: alone, it would be refused too
      const whole = ["Capability", "Signing", "Simulation", "Creation"] as const;
      for (const reason of [...apart, ...whole]) {
        const asked: Array<number> = [];
        const sending = Tx.send([pay, pay]).pipe(
          Effect.updateService(Signer.Sender, (sender) => ({
            ...sender,
            submit: (request) => {
              asked.push(request.calls.length);
              return request.calls.length === 1
                ? sender.submit(request)
                : Effect.fail(
                    new Tx.Unsupported({ reason: { _tag: reason }, message: "Not these" }),
                  );
            },
          })),
        );
        if (apart.some((each) => each === reason)) {
          assert.strictEqual((yield* sending).length, 2, reason);
          assert.deepStrictEqual(asked, [2, 1, 1], reason);
        } else {
          const error = yield* Effect.flip(sending);
          assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, reason);
          assert.deepStrictEqual(asked, [2], reason);
        }
      }
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect('batch: "atomic" fails before anything is signed', () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { calls } = yield* depositing();
      const error = yield* Tx.send(calls, { batch: "atomic" }).pipe(Effect.flip, requests.provide);
      assert.instanceOf(error, Tx.Unsupported);
      assert.strictEqual(error.reason._tag, "Atomic");
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a call that would revert is found before anything is sent, with its place", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, token, vault } = yield* setup;
      const calls = [
        { to: token, data: Token.approve(vault, 1000n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const error = yield* Tx.send(calls).pipe(Effect.flip, requests.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(error.receipts, []);
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a function the contract lacks: the message says there may be none there", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const mint = Fn.nonpayable("mint", { inputs: [Abi.uint256] });
      const error = yield* Tx.send({ to: token, data: mint(5n) }).pipe(Effect.flip);
      assert.strictEqual(
        error.message,
        `mint(5) at ${token} reverted without data: there may be no such function there, or it refuses without saying why`,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Tx.send: a key, and calls that are not estimated", (it) => {
  it.effect("one that reverts in its block is read with its own errors first", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* setup;
      // the error of the vault, as another contract has it
      class Elsewhere extends Err.make("ERC4626ExceededMaxDeposit", {
        receiver: Abi.address,
        assets: Abi.uint256,
        max: Abi.uint256,
      }) {}
      const to = `0x${"9b".repeat(20)}` as Address.Address;
      yield* Anvil.setCode(to, "0x00");
      const calls = [
        { to, data: Fn.nonpayable("poke", { errors: [Elsewhere] })() },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const error = yield* Tx.send(calls, { fields: { gas: 300_000n } }).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success", "reverted"],
      );
      assert.include(
        error.message,
        `The second call, deposit(${CAP + 1n}, ${alice}) at ${vault}, reverted: ERC4626`,
      );
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.notInstanceOf(error.reason, Elsewhere);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Tx.send: one signature per call", (it) => {
  const each = (alice: Address.Address) => TestSigner.layer({ accounts: [alice] });

  it.effect("a list of transaction fields has one set per call, whatever the steps", () =>
    Effect.gen(function* () {
      const { alice, calls } = yield* depositing();
      const receipts = yield* Tx.send(calls, {
        fields: [{ gas: 250_000n }, { gas: 350_000n }],
      }).pipe(Effect.provide(each(alice)));
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction?.gas),
        [250_000n, 350_000n],
      );
    }).pipe(quickly),
  );

  it.effect("a later call that would revert: its place among the calls, after what was mined", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const calls = [
        { to: token, data: Token.approve(vault, 1000n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const error = yield* Tx.send(calls).pipe(Effect.flip, Effect.provide(each(alice)));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      // the approval was signed and mined before the deposit was looked at
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(yield* Token(token).allowance(alice, vault), 1000n);
      assert.include(
        error.message,
        `The second call, deposit(${CAP + 1n}, ${alice}) at ${vault}, reverted`,
      );
    }).pipe(quickly),
  );

  it.effect("waited for step by step, the same call is counted in its step: 0, not 1", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const calls = [
        { to: token, data: Token.approve(vault, 1000n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const fields = { gas: 300_000n };
      const stepByStep = Effect.gen(function* () {
        const [approval, deposit] = yield* Tx.plan(calls, { batch: "never" });
        yield* Tx.wait(yield* Tx.submit(approval!, { fields }));
        // the wait is given the transactions of this step alone: the deposit is its first call
        const pending = yield* Tx.submit(deposit!, { fields });
        return yield* Effect.flip(Tx.wait(pending, { errors: Err.of(deposit!.calls) }));
      });
      const error = yield* stepByStep.pipe(Effect.provide(each(alice)));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
    }).pipe(quickly),
  );

  it.effect("a failure placed among the calls keeps what else it holds: what a node said", () =>
    Effect.gen(function* () {
      const { alice, vault, calls } = yield* depositing();
      const cause = RpcError.fromWire({ code: -32015, message: "out of gas" });
      const reason = Err.decode([], "0x");
      const outOfGas = new Tx.Reverted({ reason, call: 0, receipts: [], cause });
      // The signer sends the approval, and fails the deposit as one call of its own that a
      // node spoke of: what send places is the call and the receipts, and the rest is kept.
      const failing = Effect.updateService(Signer.Sender, (signer) => ({
        ...signer,
        submit: (request) =>
          request.calls[0]?.to === vault ? Effect.fail(outOfGas as never) : signer.submit(request),
      }));
      const error = yield* Tx.send(calls).pipe(Effect.flip, failing, Effect.provide(each(alice)));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(error.reason, reason);
      assert.strictEqual(error.cause, cause);
      assert.strictEqual(
        error.message,
        `The second call, deposit(40, ${alice}) at ${vault}, reverted without data (the node said: out of gas)`,
      );
    }).pipe(quickly),
  );

  it.effect("a later call that reverts in its block: the same, with its receipt too", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const calls = [
        { to: token, data: Token.approve(vault, 1000n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const error = yield* Tx.send(calls, { fields: { gas: 300_000n } }).pipe(
        Effect.flip,
        Effect.provide(each(alice)),
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success", "reverted"],
      );
      assert.include(
        error.message,
        `The second call, deposit(${CAP + 1n}, ${alice}) at ${vault}, reverted: ERC4626`,
      );
    }).pipe(quickly),
  );
});
