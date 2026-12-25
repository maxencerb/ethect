import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Redacted } from "effect";
import { parseTransaction, type TransactionSerializable } from "viem";
import * as Message from "../../../src/crypto/Message.ts";
import * as Secp256k1 from "../../../src/crypto/Secp256k1.ts";
import * as Signature from "../../../src/crypto/Signature.ts";
import * as Transaction from "../../../src/crypto/Transaction.ts";
import * as TypedData from "../../../src/crypto/TypedData.ts";
import {
  Address,
  type Call,
  Delegation,
  Hex,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../../src/index.ts";
import { Anvil, Eth } from "../../../src/rpc.ts";
import { ExceededMaxDeposit, Token, Vault } from "../../contract/definitions.ts";
import { accounts, compact, mirrored, ok } from "../../crypto/keys.ts";
import * as Fixtures from "../../crypto/typedData.fixtures.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { hurriedAnvil as anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import * as Counting from "../../harness/counting.ts";
import { CAP, setup } from "../../tx/kit.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf, pay, receipts, sent, submit } from "./kit.ts";

type Account = (typeof accounts)[number];

const texts = ["hello", "", "héllo wörld", "こんにちは 🦊", "0x1234", "a\nb", "x".repeat(1000)];

/** The key as a wallet exports it: no prefix, in capitals. */
const bare = (account: Account) => Redacted.make(account.hex.slice(2).toUpperCase());

/** An account whose three signatures are made by `sign`, from the digest of each. */
const signingWith = (
  address: Address.Address,
  sign: (digest: Hex.Hex) => Hex.Hex,
  seen: Array<Hex.Hex> = [],
) => ({
  address,
  sign: (digest: Hex.Hex) =>
    Effect.sync(() => {
      seen.push(digest);
      return sign(digest);
    }),
});

/** What a KMS answers for a key: the 64 bytes of a signature, with no parity. */
const kms = (account: Account) => (digest: Hex.Hex) =>
  compact(ok(Secp256k1.sign(digest, account.key)));

describe("a local signer signs", () => {
  it.effect("a text and raw bytes as viem's account does, for each of anvil's keys", () =>
    Effect.gen(function* () {
      for (const account of accounts) {
        for (const text of texts) {
          const signer = Effect.provide(Signer.privateKey(keyOf(account)));
          const viem = yield* Effect.promise(() => account.viem.signMessage({ message: text }));
          assert.strictEqual(yield* Signer.signMessage(text).pipe(signer), viem);
          const raw = Hex.fromUtf8(text);
          assert.strictEqual(yield* Signer.signMessage({ raw }).pipe(signer), viem);
        }
      }
      const raw = "0xdeadbeef";
      assert.strictEqual(
        yield* Signer.signMessage({ raw }).pipe(Effect.provide(Alice)),
        yield* Effect.promise(() => alice.viem.signMessage({ message: { raw } })),
      );
    }),
  );

  it.effect("typed data as viem's account does", () =>
    Effect.gen(function* () {
      for (const account of [alice, bob]) {
        for (const data of Object.values(Fixtures.all)) {
          assert.strictEqual(
            yield* Signer.signTypedData(data).pipe(
              Effect.provide(Signer.privateKey(bare(account))),
            ),
            yield* Effect.promise(() => account.viem.signTypedData(data as never)),
          );
        }
      }
    }),
  );

  it.effect("as the account asked for, and for no account it does not hold", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Signer.address, alice.address);
      assert.deepStrictEqual(yield* Signer.accounts, [alice.address]);
      const own = yield* Signer.signMessage("hello", { from: alice.address });
      assert.strictEqual(own, yield* Signer.signMessage("hello"));
      const others: ReadonlyArray<
        Effect.Effect<unknown, Signer.Error | Signer.Rejected, Signer.Signer | Signer.Sender>
      > = [
        Signer.signMessage("hello", { from: bob.address }),
        Signer.signTypedData(Fixtures.permit, { from: bob.address }),
        Signer.capabilities({ from: bob.address, chainId: 1 }),
      ];
      for (const refused of others) {
        const error = yield* Effect.flip(refused);
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unauthorized");
        assert.include(error.message, bob.address);
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("nothing that cannot be hashed: the failure names what is wrong", () =>
    Effect.gen(function* () {
      const typed = yield* Effect.flip(
        Signer.signTypedData({ ...Fixtures.permit, primaryType: "Missing" }),
      );
      assert.strictEqual(typed._tag === "SignerError" && typed.reason._tag, "Unknown");
      assert.include(typed.message, "Missing");
      const raw = yield* Effect.flip(Signer.signMessage({ raw: "0xzz" as Hex.Hex }));
      assert.strictEqual(raw._tag, "SignerError");
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("and says what it can do, on the chain it is told: no transport is needed", () =>
    Effect.gen(function* () {
      const expected = { atomic: "unsupported", unattended: true, all: {} };
      assert.deepStrictEqual(yield* Signer.capabilities({ chainId: 1 }), expected);
      const mine = { from: alice.address, chainId: 8453 };
      assert.deepStrictEqual(yield* Signer.capabilities(mine), expected);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("or on the chain of the transport, which then has to say it", () =>
    Effect.gen(function* () {
      const asked: Array<number> = [];
      const recording = Signer.Sender.of({
        ...(yield* Signer.Sender),
        capabilities: (_account, chainId) =>
          Effect.sync(() => {
            asked.push(chainId);
            return { atomic: "supported", unattended: false, all: {} };
          }),
      });
      const onChain = (answer: Effect.Effect<unknown, Transport.Error>) =>
        Signer.capabilities().pipe(
          Effect.provideService(Signer.Sender, recording),
          Effect.provideService(Transport.Transport, { request: () => answer }),
        );
      assert.strictEqual((yield* onChain(Effect.succeed("0x2105"))).atomic, "supported");
      assert.deepStrictEqual(asked, [8453]);

      // a node that cannot say its chain is a signer that cannot answer
      const away = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node could not be reached",
      });
      const unreachable = yield* Effect.flip(onChain(Effect.fail(away)));
      assert.deepStrictEqual(
        [unreachable._tag, unreachable.reason._tag, unreachable.message],
        ["SignerError", "Unknown", "The node could not be reached"],
      );
      const refusal = RpcError.fromWire({ code: -32000, message: "no chain today" });
      const refused = yield* Effect.flip(onChain(Effect.fail(refusal)));
      assert.strictEqual(refused.reason._tag, "Unknown");
      assert.strictEqual(refused.cause, refusal);
      assert.deepStrictEqual(asked, [8453]);
    }).pipe(Effect.provide(Alice)),
  );
});

describe("Signer.fromSign and Signer.make", () => {
  it.effect("builds the three signatures from 64 bytes, and finds their parity", () =>
    Effect.gen(function* () {
      const seen: Array<Hex.Hex> = [];
      const Kms = Signer.fromSign(signingWith(bob.address, kms(bob), seen));
      assert.deepStrictEqual(yield* Signer.accounts.pipe(Effect.provide(Kms)), [bob.address]);
      for (const text of texts) {
        assert.strictEqual(
          yield* Signer.signMessage(text).pipe(Effect.provide(Kms)),
          yield* Effect.promise(() => bob.viem.signMessage({ message: text })),
        );
      }
      assert.strictEqual(
        yield* Signer.signTypedData(Fixtures.permit).pipe(Effect.provide(Kms)),
        yield* Effect.promise(() => bob.viem.signTypedData(Fixtures.permit as never)),
      );
      // one digest of 32 bytes each: the signer never saw a message or a struct
      assert.strictEqual(seen.length, texts.length + 1);
      assert.isTrue(seen.every((digest) => Hex.size(digest) === 32));
    }),
  );

  it.effect("takes 65 bytes, and a signature a node would refuse: its `s` is put low", () =>
    Effect.gen(function* () {
      const high = (digest: Hex.Hex) =>
        Signature.toHex(mirrored(ok(Secp256k1.sign(digest, bob.key))));
      assert.strictEqual(
        yield* Signer.signMessage("hello").pipe(
          Effect.provide(Signer.fromSign(signingWith(bob.address, high))),
        ),
        yield* Effect.promise(() => bob.viem.signMessage({ message: "hello" })),
      );
    }),
  );

  it.effect("refuses a signature that is not the account's, of 65 bytes or 64", () =>
    Effect.gen(function* () {
      // the address of one account, the key of another
      const Wrong = Signer.fromSign(signingWith(bob.address, kms(carol)));
      const error = yield* Effect.flip(Signer.signMessage("hello").pipe(Effect.provide(Wrong)));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InvalidKey");
      assert.include(error.message, bob.address);
      const whole = (digest: Hex.Hex) => Signature.toHex(ok(Secp256k1.sign(digest, carol.key)));
      const Whole = Signer.fromSign(signingWith(bob.address, whole));
      const typed = Signer.signTypedData(Fixtures.permit).pipe(Effect.provide(Whole));
      assert.strictEqual((yield* Effect.flip(typed))._tag, "SignerError");
      const garbage = Signer.fromSign(signingWith(bob.address, () => "0x1234"));
      const short = yield* Effect.flip(Signer.signMessage("hello").pipe(Effect.provide(garbage)));
      assert.strictEqual(short._tag, "SignerError");
    }),
  );

  it.effect("refuses what an account of its own signs with another key", () =>
    Effect.gen(function* () {
      // the address of one account, the key of another: a device on the wrong account
      const Device = Signer.make({
        address: bob.address,
        signMessage: (message) => Effect.succeed(kms(carol)(ok(Message.digest({ raw: message })))),
        signTypedData: (data) =>
          Effect.succeed(
            Signature.toHex(ok(Secp256k1.sign(ok(TypedData.digest(data)), carol.key))),
          ),
        signTransaction: () => Effect.die("not asked"),
      });
      for (const signed of [Signer.signMessage("hello"), Signer.signTypedData(Fixtures.permit)]) {
        const error = yield* Effect.flip(signed.pipe(Effect.provide(Device)));
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InvalidKey");
        assert.include(error.message, bob.address);
      }
    }),
  );

  it.effect("an account of its own signs what it is given, and may refuse", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const Device = Signer.make({
        address: bob.address,
        signMessage: (message) => {
          asked.push(message);
          return message === Hex.fromUtf8("no")
            ? Effect.fail(new Signer.Rejected({ message: "The button on the device said no" }))
            : Effect.succeed(kms(bob)(ok(Message.digest({ raw: message }))));
        },
        signTypedData: () => Effect.die("not asked"),
        signTransaction: () => Effect.die("not asked"),
      });
      assert.strictEqual(
        yield* Signer.signMessage("yes").pipe(Effect.provide(Device)),
        yield* Effect.promise(() => bob.viem.signMessage({ message: "yes" })),
      );
      const refused = yield* Effect.flip(Signer.signMessage("no").pipe(Effect.provide(Device)));
      assert.strictEqual(refused._tag, "SignerRejected");
      // the account is given the bytes of the message, not a digest
      assert.deepStrictEqual(asked, [Hex.fromUtf8("yes"), Hex.fromUtf8("no")]);
    }),
  );
});

anvil("a local signer signs a transaction", (it) => {
  /** Signs `call` without sending it, as the signer in context. */
  const sign = (call: Call.Encoded, fields: Tx.Fields = {}, from = alice.address) =>
    Signer.Sender.use((signer) => signer.signTransaction(from, call, fields));

  const fees = { maxFeePerGas: 3n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

  it.effect("as viem's account does, for each type", () =>
    Effect.gen(function* () {
      const call = pay(bob.address, 7n);
      const list = [{ address: carol.address, storageKeys: [`0x${"00".repeat(32)}`] }] as const;
      const each: ReadonlyArray<Tx.Fields> = [
        { nonce: 5, gas: 21_000n, ...fees },
        { nonce: 5, gas: 30_000n, ...fees, accessList: list },
        { nonce: 0, gas: 21_000n, gasPrice: 2n * 10n ** 9n },
        { nonce: 1, gas: 30_000n, gasPrice: 2n * 10n ** 9n, accessList: list },
        { nonce: 2, gas: 21_000n, gasPrice: 2n * 10n ** 9n, type: "legacy" },
      ];
      for (const fields of each) {
        const signed = yield* sign(call, fields);
        const viem = { ...call, ...fields, chainId: ANVIL } as TransactionSerializable;
        assert.strictEqual(
          signed.raw,
          yield* Effect.promise(() => alice.viem.signTransaction(viem)),
        );
        assert.deepStrictEqual(
          { nonce: signed.nonce, from: signed.from, chainId: signed.chainId },
          { nonce: fields.nonce, from: alice.address, chainId: ANVIL },
        );
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("by a KMS, from the one digest it is given, and not with another key", () =>
    Effect.gen(function* () {
      const fields = { nonce: 0, gas: 21_000n, ...fees };
      const call = pay(carol.address, 3n);
      const seen: Array<Hex.Hex> = [];
      const Kms = Signer.fromSign(signingWith(bob.address, kms(bob), seen));
      const signed = yield* sign(call, fields, bob.address).pipe(Effect.provide(Kms));
      const viem = { ...call, ...fields, chainId: ANVIL } as TransactionSerializable;
      assert.strictEqual(signed.raw, yield* Effect.promise(() => bob.viem.signTransaction(viem)));
      assert.deepStrictEqual(seen, [
        ok(Transaction.digestResult({ ...call, ...fields, chainId: ANVIL })),
      ]);

      // the address of one account, the key of another, through either way of signing elsewhere
      const Wrong = Signer.fromSign(signingWith(bob.address, kms(carol)));
      const Device = Signer.make({
        address: bob.address,
        signTransaction: (transaction) =>
          Effect.succeed(kms(carol)(ok(Transaction.digestResult(transaction)))),
        signMessage: () => Effect.die("not asked"),
        signTypedData: () => Effect.die("not asked"),
      });
      for (const signer of [Wrong, Device]) {
        const error = yield* Effect.flip(
          sign(call, fields, bob.address).pipe(Effect.provide(signer)),
        );
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InvalidKey");
        assert.include(error.message, bob.address);
      }
    }),
  );

  it.effect("with every field set: nothing is asked of the node but its chain", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      yield* sign(pay(bob.address), { nonce: 0, gas: 21_000n, ...fees }).pipe(counter.provide);
      assert.deepStrictEqual(
        counter.requests.map((request) => request.method),
        ["eth_chainId"],
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("and sends nothing: the bytes are a transaction the node accepts", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const signed = yield* sign(pay(bob.address, 9n)).pipe(counter.provide);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      assert.strictEqual(signed.nonce, 0);
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "pending"), 0);

      // signed again, it has the same nonce: none was taken
      assert.strictEqual((yield* sign(pay(bob.address, 9n))).nonce, 0);
      assert.strictEqual(yield* Eth.sendRawTransaction(signed.raw), signed.hash);
      const receipt = yield* Chain.mined(signed.hash);
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.from, alice.address);
      assert.strictEqual((yield* Eth.getTransactionByHash(signed.hash))!.value, 9n);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("at the nonce the next send would take", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const first = yield* sent(alice.address, [pay(bob.address)]);
      assert.deepStrictEqual(first.nonces, [0]);
      assert.strictEqual((yield* sign(pay(bob.address))).nonce, 1);
      // looking took nothing
      assert.deepStrictEqual((yield* sent(alice.address, [pay(bob.address)])).nonces, [1]);
      assert.strictEqual((yield* sign(pay(bob.address))).nonce, 2);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("or fails as the node says when the call would revert", () =>
    Effect.gen(function* () {
      // a creation whose code reverts with four bytes
      const reverting: Call.Encoded = {
        to: undefined,
        data: "0x63deadbeef6000526004601cfd",
        value: 0n,
      };
      const error = yield* Effect.flip(sign(reverting));
      assert.strictEqual(error._tag, "RpcError");
      assert.deepStrictEqual(error._tag === "RpcError" && error.reason, {
        _tag: "ExecutionReverted",
        data: "0xdeadbeef",
      });
      // a refusal says why, as one of a send does
      const poor = yield* Effect.flip(sign({ ...pay(bob.address), value: 10n ** 30n }));
      assert.strictEqual(poor._tag === "SignerError" && poor.reason._tag, "InsufficientFunds");
      // a type that needs what the fields do not hold: no node would take its bytes
      const unsigned = yield* Effect.flip(sign(pay(bob.address), { type: "eip7702" }));
      assert.strictEqual(unsigned._tag === "SignerError" && unsigned.reason._tag, "Unknown");
      assert.match(unsigned.message, /authorizationList/);
      const blobs = yield* Effect.flip(sign(pay(bob.address), { type: "eip4844" }));
      assert.strictEqual(blobs._tag === "TxUnsupported" && blobs.reason._tag, "Signing");
      const other = yield* Effect.flip(sign(pay(bob.address), {}, bob.address));
      assert.strictEqual(other._tag === "SignerError" && other.reason._tag, "Unauthorized");
    }).pipe(Effect.provide(Alice)),
  );
});

/** The pauses between two looks are short, and the 2 s a look may take stay as they are. */
const looking: typeof anvil = (name, suite) => anvil(name, suite, { longest: 1_000 });

looking("Signer.signTransaction looks before it signs, as Tx.submit does", (it) => {
  const NOWHERE = `0x${"9b".repeat(20)}` as Address.Address;
  const transfer = { to: NOWHERE, data: Token.transfer(bob.address, 5n) };

  /** What each of the two fails with, and that they say the same. Nothing is signed. */
  const both = (call: Call.Call<unknown, unknown>, fields: Tx.Fields = {}) =>
    Effect.gen(function* () {
      const submitted: Error = yield* Effect.flip(Tx.submit(call, { fields }));
      const signed: Tx.Failure<unknown> = yield* Effect.flip(
        Signer.signTransaction(call, { fields }),
      );
      assert.deepStrictEqual<Error>(signed, submitted);
      assert.strictEqual(signed.message, submitted.message);
      return signed;
    });

  it.effect("no contract where the call goes: nothing is signed, whatever is set", () =>
    Effect.gen(function* () {
      const error = yield* both(transfer);
      assert.instanceOf(error, Tx.NoContract);
      assert.strictEqual(error.to, NOWHERE);
      const all = {
        nonce: 0,
        gas: 60_000n,
        maxFeePerGas: 3n * 10n ** 9n,
        maxPriorityFeePerGas: 1n,
      };
      assert.instanceOf(yield* both(transfer, all), Tx.NoContract);
      assert.instanceOf(yield* both({ ...transfer, to: Address.zero }), Tx.NoContract);
      // the contract the account would delegate to is not there either
      const delegating = yield* Effect.flip(
        Signer.signTransaction(pay(bob.address)).pipe(Tx.delegate(NOWHERE)),
      );
      assert.instanceOf(delegating, Tx.NoContract);
      // raw bytes are what was asked for, and so is ether alone
      yield* Signer.signTransaction({ to: NOWHERE, data: "0x12345678" });
      yield* Signer.signTransaction({ to: NOWHERE, value: 1n });
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a bundle: what an earlier transaction deploys is called, and delegated to", () =>
    Effect.gen(function* () {
      const { address, code } = simple7702;
      const counter = Counting.make();
      const call = { ...transfer, to: address };
      const fees = { maxFeePerGas: 3n * 10n ** 9n, maxPriorityFeePerGas: 1n };
      const fields = { ...fees, gas: 100_000n };
      const [called, delegated] = yield* Effect.all([
        Signer.signTransaction(call, { fields, deployedLater: true }),
        Signer.signTransaction(pay(bob.address), { fields, deployedLater: true }).pipe(
          Tx.delegate(address),
        ),
      ]).pipe(counter.provide);
      assert.strictEqual(counter.count("eth_getCode"), 0);
      assert.strictEqual(parseTransaction(called.raw).to?.toLowerCase(), address);
      // the transaction before it in the bundle
      yield* Anvil.setCode(address, code);
      yield* Eth.sendRawTransaction(delegated.raw);
      yield* Tx.wait(Tx.fromSigned(delegated));
      assert.deepStrictEqual(yield* Delegation.get(alice.address), Option.some(address));
    }).pipe(Effect.provide(Alice)),
  );

  it.effect(
    "a call that would revert: the error its function declares, unless the gas is set",
    () =>
      Effect.gen(function* () {
        const vault = yield* setup;
        const [approve, deposit] = [
          { to: vault.token, data: Token.approve(vault.vault, 1000n) },
          { to: vault.vault, data: Vault.deposit(CAP + 1n, alice.address) },
        ];
        yield* Tx.send(approve);
        const error = yield* both(deposit);
        assert(error._tag === "TxReverted");
        assert.instanceOf(error.reason, ExceededMaxDeposit);
        const gas = 300_000n;
        const signed = yield* Signer.signTransaction(deposit, { fields: { gas } });
        assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "pending"), signed.nonce);
      }).pipe(Effect.provide(Alice)),
  );
});

anvil("signers that sign elsewhere send", (it) => {
  it.effect("a KMS that gives 64 bytes: the transaction is the account's", () =>
    Effect.gen(function* () {
      const seen: Array<Hex.Hex> = [];
      const Kms = Signer.fromSign(signingWith(bob.address, kms(bob), seen));
      const pending = yield* sent(bob.address, [pay(carol.address, 4n)]).pipe(Effect.provide(Kms));
      const [receipt] = yield* receipts(pending);
      assert.strictEqual(receipt!.status, "success");
      assert.strictEqual(receipt!.from, bob.address);
      assert.strictEqual(seen.length, 1);
    }),
  );

  it.effect("and a key that is not the account's sends nothing", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const Wrong = Signer.fromSign(signingWith(bob.address, kms(carol)));
      const error = yield* Effect.flip(submit(bob.address, [pay(carol.address)])).pipe(
        Effect.provide(Wrong),
        counter.provide,
      );
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InvalidKey");
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      // the nonce it took is given back: the same key, right this time, sends at 0
      const Right = Signer.fromSign(signingWith(bob.address, kms(bob)));
      const pending = yield* sent(bob.address, [pay(carol.address)]).pipe(Effect.provide(Right));
      assert.deepStrictEqual(pending.nonces, [0]);
    }),
  );

  it.effect("and neither does an account of its own whose key is not the account's", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const Device = Signer.make({
        address: bob.address,
        signTransaction: (transaction) =>
          Effect.succeed(
            Signature.toHex(
              ok(Secp256k1.sign(ok(Transaction.digestResult(transaction)), carol.key)),
            ),
          ),
        signMessage: () => Effect.die("not asked"),
        signTypedData: () => Effect.die("not asked"),
      });
      const error = yield* Effect.flip(submit(bob.address, [pay(carol.address)])).pipe(
        Effect.provide(Device),
        counter.provide,
      );
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "InvalidKey");
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
    }),
  );

  it.effect("an account of its own is given the transaction, flat and whole", () =>
    Effect.gen(function* () {
      const asked: Array<Signer.Unsigned> = [];
      const Device = Signer.make({
        address: bob.address,
        signTransaction: (transaction) => {
          asked.push(transaction);
          return Effect.succeed(kms(bob)(ok(Transaction.digestResult(transaction))));
        },
        signMessage: () => Effect.die("not asked"),
        signTypedData: () => Effect.die("not asked"),
      });
      const pending = yield* sent(bob.address, [pay(carol.address, 2n)]).pipe(
        Effect.provide(Device),
      );
      yield* receipts(pending);
      assert.strictEqual(asked.length, 1);
      const { maxFeePerGas, maxPriorityFeePerGas, ...rest } = asked[0]!;
      assert.deepStrictEqual(rest, {
        to: carol.address,
        data: "0x",
        value: 2n,
        chainId: ANVIL,
        nonce: 0,
        gas: 21_000n,
      });
      assert.isTrue(maxFeePerGas! >= maxPriorityFeePerGas!);
    }),
  );
});

anvil("Signer.all", (it) => {
  const Kms = Signer.fromSign(signingWith(bob.address, kms(bob)));
  const Team = Signer.all([Alice, Kms, Signer.privateKey(keyOf(bob))]);

  it.effect("holds every account of every signer, each once", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Signer.accounts, [alice.address, bob.address]);
      assert.strictEqual(yield* Signer.address, alice.address);
    }).pipe(Effect.provide(Team)),
  );

  it.effect("sends and signs as the signer that holds the account asked for", () =>
    Effect.gen(function* () {
      const fromAlice = yield* sent(alice.address, [pay(carol.address)]);
      const fromBob = yield* sent(bob.address, [pay(carol.address)]);
      const mined = yield* Effect.forEach([fromAlice, fromBob], receipts);
      assert.deepStrictEqual(
        mined.flat().map((receipt) => receipt.from),
        [alice.address, bob.address],
      );
      assert.strictEqual(
        yield* Signer.signMessage("hello", { from: bob.address }),
        yield* Effect.promise(() => bob.viem.signMessage({ message: "hello" })),
      );
      assert.strictEqual(
        yield* Signer.signTypedData(Fixtures.permit, { from: alice.address }),
        yield* Effect.promise(() => alice.viem.signTypedData(Fixtures.permit as never)),
      );
      assert.deepStrictEqual(yield* Signer.capabilities({ from: bob.address }), {
        atomic: "unsupported",
        unattended: true,
        all: {},
      });
    }).pipe(Effect.provide(Team)),
  );

  it.effect("an account held twice goes to the first signer that holds it", () =>
    Effect.gen(function* () {
      const seen: Array<Hex.Hex> = [];
      const First = Signer.fromSign(signingWith(bob.address, kms(bob), seen));
      const never = Signer.fromSign(signingWith(bob.address, () => "0x"));
      yield* Signer.signMessage("hello", { from: bob.address }).pipe(
        Effect.provide(Signer.all([Alice, First, never])),
      );
      assert.strictEqual(seen.length, 1);
    }),
  );

  it.effect("and an account nobody holds is refused", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(submit(carol.address, [pay(alice.address)]));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unauthorized");
      assert.include(error.message, carol.address);
      const signer = yield* Signer.Sender;
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "1",
        from: alice.address,
        chainId: ANVIL,
      };
      // the handle goes to the signer of its account, which gave none
      assert.include((yield* Effect.flip(signer.status(handle))).message, "no handle");
    }).pipe(Effect.provide(Team)),
  );

  it.effect("fails to be built when one of its signers does", () =>
    Effect.gen(function* () {
      const Broken = Signer.all([Alice, Signer.privateKey(Redacted.make("not a key"))]);
      const error = yield* Effect.flip(Signer.accounts.pipe(Effect.provide(Broken)));
      assert.strictEqual(error.reason._tag, "InvalidKey");
    }),
  );
});
