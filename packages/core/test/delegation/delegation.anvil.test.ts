import { assert } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { signAuthorization } from "viem/accounts";
import {
  Address,
  Call,
  Delegation,
  type Hex,
  RpcError,
  Signature,
  Signer,
  SignOnly,
  Transaction,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { Failed, Probe } from "../contract/definitions.ts";
import { ok } from "../crypto/keys.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf } from "../signer/local/kit.ts";
import { CAP, quickly } from "../tx/kit.ts";
import {
  Batching,
  chain,
  delegateOf,
  deployed,
  deposit,
  found,
  oneByOne,
  paramsOf,
} from "./kit.ts";

const nonceOf = (account: Address.Address) => Eth.getTransactionCount(account, "latest");
const pay = { to: carol.address, value: 1n };

anvil("an account that delegates", (it) => {
  it.effect("Delegation.set and revoke: one transaction each, that does nothing else", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const receipt = yield* Delegation.set(simple7702.address);
      assert.deepStrictEqual([receipt.status, receipt.type], ["success", "eip7702"]);
      const sent = (yield* Eth.getTransactionByHash(receipt.transactionHash))!;
      assert.deepStrictEqual([sent.to, sent.value, sent.input], [Address.zero, 0n, "0x"]);
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
      assert.strictEqual(yield* nonceOf(alice.address), nonce + 2);

      yield* Delegation.set(basic.address);
      assert.strictEqual(yield* delegateOf(alice.address), basic.address);

      yield* Delegation.revoke;
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
      assert.strictEqual(yield* Eth.getCode(alice.address, "latest"), "0x");
      assert.strictEqual(yield* nonceOf(alice.address), nonce + 6);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Delegation.get, at a block: what it was then", () =>
    Effect.gen(function* () {
      yield* deployed;
      const before = yield* Eth.blockNumber();
      yield* Delegation.set(simple7702.address);
      const at = yield* Delegation.get(alice.address).pipe(Call.block(before));
      assert.strictEqual(at._tag, "None");
      // a contract delegates to nothing
      assert.strictEqual(yield* delegateOf(simple7702.address), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Delegation.check, at a block: an authorization that was good then", () =>
    Effect.gen(function* () {
      yield* deployed;
      const good = yield* signedByBob(simple7702.address);
      const before = yield* Eth.blockNumber();
      yield* Tx.send({ to: carol.address }, { fields: { authorizationList: [good] } });
      const now = yield* Effect.flip(Delegation.check(good));
      assert.strictEqual(now._tag === "DelegationSkipped" && now.reason._tag, "Nonce");
      assert.strictEqual(yield* Delegation.check(good).pipe(Call.block(before)), bob.address);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Tx.delegate: with the calls, in the first transaction only", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const receipts = yield* Tx.send([pay, pay]).pipe(Tx.delegate(simple7702.address), oneByOne);
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip7702", "eip1559"],
      );
      assert.strictEqual(yield* nonceOf(alice.address), nonce + 3);
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
      // and nothing of it stays for the next send
      const next = yield* Tx.send(pay);
      assert.strictEqual(next.type, "eip1559");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the account runs its new code in that same transaction", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      yield* Tx.send({ to: alice.address, data: Probe.set(7n) }).pipe(Tx.delegate(probe));
      // written in the storage of the account, by the code of the contract
      assert.strictEqual(yield* Probe(alice.address).value(), 7n);
      assert.strictEqual(yield* Probe(probe).value(), 0n);
      yield* Delegation.revoke;
      assert.strictEqual(yield* Eth.getStorageAt(alice.address, "0x0", "latest"), word(7n));
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a call that would revert is found before anything is signed for good", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const nonce = yield* nonceOf(alice.address);
      const send = Tx.send({ to: alice.address, data: Probe.fail() }).pipe(Tx.delegate(probe));
      const error = yield* Effect.flip(send);
      assert.strictEqual(error._tag, "TxReverted");
      assert.isTrue(error._tag === "TxReverted" && error.reason instanceof Failed);
      assert.strictEqual(yield* nonceOf(alice.address), nonce);
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("signs nothing before that, and the node that measures is given no signature", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const asked: Array<string> = [];
      const signs = (what: string, digest: Effect.Effect<Hex.Hex, unknown>) =>
        Effect.map(Effect.orDie(digest), (digest) => {
          asked.push(what);
          return Signature.toHex(ok(Secp256k1.sign(digest, alice.key)));
        });
      const Device = Signer.make({
        address: alice.address,
        signMessage: () => Effect.die("not asked"),
        signTypedData: () => Effect.die("not asked"),
        signTransaction: (transaction) => signs("transaction", Transaction.digest(transaction)),
        signAuthorization: (unsigned) => signs("authorization", Delegation.digest(unsigned)),
      });
      yield* Effect.gen(function* () {
        const reverts = { to: alice.address, data: Probe.fail() };
        const works = { to: alice.address, data: Probe.set(1n) };
        for (const calls of [reverts, [works, reverts]] as const) {
          const error = yield* Effect.flip(
            Tx.submit(calls as ReadonlyArray<Call.Call<any, any, any>>).pipe(Tx.delegate(probe)),
          );
          assert.strictEqual(error._tag, "TxReverted");
          assert.deepStrictEqual(asked, []);
        }
        const counter = Counting.make();
        const nonce = yield* nonceOf(alice.address);
        yield* Tx.submit(works).pipe(Tx.delegate(probe), counter.provide);
        assert.deepStrictEqual(asked, ["authorization", "transaction"]);
        const from = Address.checksum(alice.address);
        for (const [request, , overrides] of paramsOf(counter.requests, "eth_estimateGas")) {
          const { authorizationList: [listed] = [] } = request as {
            readonly authorizationList?: ReadonlyArray<{ readonly r: string; readonly s: string }>;
          };
          // the account runs the code, as it will: a list nobody signed gives it to no account
          assert.deepStrictEqual(overrides, {
            [from]: { nonce: `0x${nonce.toString(16)}`, code: Delegation.toCode(probe) },
          });
          if (listed !== undefined) assert.deepStrictEqual([listed.r, listed.s], ["0x1", "0x1"]);
        }
      }).pipe(Effect.provide(Device));
    }).pipe(quickly),
  );

  it.effect("and one that is mined says why: it is run again with its authorizations", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const nonce = yield* nonceOf(alice.address);
      const counter = Counting.make();
      const call = { to: alice.address, data: Probe.fail() };
      const send = Tx.send(call, { fields: { gas: 200_000n } }).pipe(Tx.delegate(probe));
      const error = yield* Effect.flip(send).pipe(counter.provide);
      // at the nonce the account had: its authorization is good after that one, and nowhere else
      const again = paramsOf(counter.requests, "eth_call").find((params) => params.length === 4);
      assert.deepStrictEqual(again![2], {
        [Address.checksum(alice.address)]: { nonce: `0x${nonce.toString(16)}` },
      });
      assert.strictEqual(error._tag, "TxReverted");
      if (error._tag !== "TxReverted") return;
      assert.isTrue(error.reason instanceof Failed);
      assert.deepStrictEqual([error.call, error.receipts.length], [0, 1]);
      // the revert undid the call, and not the delegation
      assert.strictEqual(yield* delegateOf(alice.address), probe);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("with a nonce that is set: the authorization is for the one after it", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const pending = yield* Tx.submit(pay, { fields: { nonce } }).pipe(
        Tx.delegate(simple7702.address),
      );
      yield* Tx.wait(pending);
      const [sent] = yield* found(pending as Tx.Transactions);
      assert.strictEqual(sent!.authorizationList![0]!.nonce, BigInt(nonce + 1));
      const next = (yield* Tx.submit(pay)) as Tx.Transactions;
      assert.deepStrictEqual(next.nonces, [nonce + 2]);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

/** Two payments in one call of the account to itself, through the code it takes. */
const batch: Call.Call<unknown> = {
  to: alice.address,
  data: Effect.runSync(
    Delegation.simple7702.encode([
      { to: carol.address, data: "0x", value: 3n },
      { to: bob.address, data: "0x", value: 4n },
    ]),
  ),
};

anvil("a transaction that is signed and not sent", (it) => {
  it.effect("delegates as the one a submit sends: the same bytes, and they do what they say", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const before = yield* Eth.getBalance(carol.address, "latest");
      const signed = yield* Signer.signTransaction(batch).pipe(Tx.delegate(simple7702.address));
      const { transaction } = yield* Transaction.parse(signed.raw);
      assert.deepStrictEqual([signed.nonce, transaction.type], [nonce, "eip7702"]);
      const [authorization, ...more] = transaction.authorizationList!;
      assert.deepStrictEqual([authorization!.nonce, more.length], [BigInt(nonce + 1), 0]);
      // nothing was sent and no nonce taken: the submit after it makes the same transaction
      const pending = yield* Tx.submit(batch).pipe(Tx.delegate(simple7702.address));
      assert.deepStrictEqual(pending._tag === "Transactions" && pending.hashes, [signed.hash]);
      yield* Tx.wait(pending);
      assert.strictEqual(yield* Eth.getBalance(carol.address, "latest"), before + 3n);
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is made as is said around it, and its own argument wins", () =>
    Effect.gen(function* () {
      yield* deployed;
      const { parse } = Transaction;
      const all = Effect.provide(Signer.all([Alice, Signer.privateKey(keyOf(bob))]));
      const said = yield* Signer.signTransaction(pay).pipe(
        Tx.from(bob.address),
        Tx.fields([{ nonce: 7, gas: 50_000n }]),
        all,
      );
      assert.deepStrictEqual([said.from, said.nonce], [bob.address, 7]);
      assert.strictEqual((yield* parse(said.raw)).transaction.gas, 50_000n);
      const own = yield* Signer.signTransaction(pay, {
        from: alice.address,
        fields: { nonce: 9 },
      }).pipe(Tx.from(bob.address), Tx.fields({ nonce: 7, gas: 50_000n }), all);
      assert.deepStrictEqual([own.from, own.nonce], [alice.address, 9]);
      assert.strictEqual((yield* parse(own.raw)).transaction.gas, 21_000n);
      // a list has one set for each call, and this is one call
      const two = yield* Effect.flip(
        Signer.signTransaction(pay).pipe(Tx.fields([{ nonce: 7 }, { nonce: 8 }]), all),
      );
      assert.strictEqual(two._tag === "TxUnsupported" && two.reason._tag, "Signing");
    }).pipe(quickly),
  );

  it.effect("adds its authorization to those the fields have, and not the same one twice", () =>
    Effect.gen(function* () {
      yield* deployed;
      const listed = (signed: Signer.Signed) =>
        Effect.map(Transaction.parse(signed.raw), ({ transaction }) =>
          transaction.authorizationList!.map(({ address, nonce }) => [address, nonce]),
        );
      const mine = yield* Signer.signAuthorization(basic.address, { nonce: 6 });
      const others = yield* signedByBob(basic.address);
      const fields = { nonce: 5, authorizationList: [others, mine] };
      const signing = Signer.signTransaction(pay, { fields });
      const three = yield* signing.pipe(Tx.delegate(simple7702.address));
      const two = [
        [basic.address, 0n],
        [basic.address, 6n],
      ];
      assert.deepStrictEqual(yield* listed(three), [...two, [simple7702.address, 7n]]);
      // the fields of a transaction that delegates already hold what it signed
      const set = Signer.signTransaction(pay, { fields: { ...fields, gas: 200_000n } });
      assert.deepStrictEqual(yield* listed(yield* set.pipe(Tx.delegate(basic.address))), two);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("signs nothing for what cannot be: a deployment, a call that reverts", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const authorizer = yield* Signer.Authorizer;
      const refusal = (call: Call.Call<any, any>) =>
        Signer.signTransaction(call).pipe(
          Tx.delegate(probe),
          Effect.provideService(Signer.Authorizer, {
            ...authorizer,
            signAuthorization: () => Effect.die("an authorization was signed"),
          }),
          Effect.flip,
        );
      const creation = yield* refusal({ data: "0x6001" });
      assert.strictEqual(creation._tag === "TxUnsupported" && creation.reason._tag, "Creation");
      const reverts = yield* refusal({ to: alice.address, data: Probe.fail() });
      assert.strictEqual(reverts._tag, "TxReverted");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("refuses a capability asked around it, unless it is optional", () =>
    Effect.gen(function* () {
      const asking = (optional: boolean) =>
        Signer.signTransaction(pay).pipe(
          Tx.capabilities({ paymasterService: { url: "https://example.com", optional } }),
        );
      const error = yield* Effect.flip(asking(false));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Capability");
      assert.include(error.message, "paymasterService");
      assert.strictEqual((yield* asking(true)).from, alice.address);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

const word = (value: bigint): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

/** Bob signs that they take the code of a contract, and hands it to whoever sends it. */
const signedByBob = (
  delegate: Address.Address,
  options?: Parameters<typeof Signer.signAuthorization>[1],
) =>
  Signer.signAuthorization(delegate, options).pipe(Effect.provide(SignOnly.privateKey(keyOf(bob))));

anvil("an account that delegates in the transaction of another", (it) => {
  it.effect("signs, is checked, and the sender pays", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const authorization = yield* signedByBob(probe);
      assert.deepStrictEqual([authorization.chainId, authorization.nonce], [BigInt(ANVIL), 0n]);
      const before = yield* Eth.getBalance(bob.address, "latest");

      assert.strictEqual(yield* Delegation.check(authorization), bob.address);
      const receipt = yield* Tx.send(
        { to: bob.address, data: Probe.set(9n) },
        { fields: { authorizationList: [authorization] } },
      );
      assert.deepStrictEqual([receipt.type, receipt.from], ["eip7702", alice.address]);
      assert.strictEqual(yield* delegateOf(bob.address), probe);
      assert.strictEqual(yield* Probe(bob.address).value(), 9n);
      assert.strictEqual(yield* Eth.getBalance(bob.address, "latest"), before);
      // the account that delegates has used a nonce, and the sender one
      assert.strictEqual(yield* nonceOf(bob.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the authorization of another library is taken, zeros in front and all", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      // a signature with an `r` or an `s` that starts with a zero: one nonce in about 8 gives one
      const signed = yield* Effect.promise(async () => {
        for (let chainId = ANVIL, nonce = 0; ; nonce++) {
          const { r, s, yParity } = await signAuthorization({
            address: probe,
            chainId,
            nonce,
            privateKey: bob.hex,
          });
          if (r.startsWith("0x0") || s.startsWith("0x0")) {
            const held = { address: probe, chainId: BigInt(chainId), nonce: BigInt(nonce) };
            return { ...held, r, s, yParity: yParity! };
          }
        }
      });
      yield* Anvil.setNonce(bob.address, Number(signed.nonce));
      assert.strictEqual(yield* Delegation.check(signed), bob.address);
      const fields = { authorizationList: [signed] };
      yield* Tx.send({ to: bob.address, data: Probe.set(1n) }, { fields });
      assert.strictEqual(yield* delegateOf(bob.address), probe);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect(
    "the authorizations of a transaction that was read go with the call it is given to",
    () =>
      Effect.gen(function* () {
        yield* deployed;
        const authorization = yield* signedByBob(simple7702.address);
        const { transaction } = yield* Effect.flatMap(
          Transaction.serialize({
            chainId: 1,
            to: alice.address,
            value: 999n,
            data: "0xdeadbeef",
            nonce: yield* nonceOf(alice.address),
            gas: 200_000n,
            maxFeePerGas: 3n * 10n ** 9n,
            maxPriorityFeePerGas: 7n,
            authorizationList: [authorization],
          }),
          Transaction.parse,
        );
        const receipt = yield* Tx.send({ to: carol.address, value: 1n }, { fields: transaction });
        const sent = (yield* Eth.getTransactionByHash(receipt.transactionHash))!;
        assert.deepStrictEqual([sent.to, sent.value, sent.input], [carol.address, 1n, "0x"]);
        assert.deepStrictEqual(sent.type === "eip7702" && sent.authorizationList, [authorization]);
        assert.strictEqual(yield* delegateOf(bob.address), simple7702.address);
      }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("what the chain would pass over is said before it is sent", () =>
    Effect.gen(function* () {
      yield* deployed;
      const skipped = (...given: Parameters<typeof Delegation.check>) =>
        Effect.map(Effect.flip(Delegation.check(...given)), (error) => {
          assert.strictEqual(error._tag, "DelegationSkipped");
          return error._tag === "DelegationSkipped"
            ? { reason: error.reason, authority: error.authority, message: error.message }
            : undefined;
        });
      const good = yield* signedByBob(simple7702.address);
      const counter = Counting.make();

      const unsigned = yield* skipped({ ...good, yParity: 2 }).pipe(counter.provide);
      assert.deepStrictEqual(unsigned, {
        reason: { _tag: "Signature" },
        authority: undefined,
        message: "yParity is neither 0 nor 1: 2",
      });
      // nothing is asked of a node for that one
      assert.deepStrictEqual(counter.requests, []);

      const elsewhere = yield* Signer.Authorizer.use((authorizer) =>
        authorizer.signAuthorization(bob.address, { address: good.address, nonce: 0, chainId: 1 }),
      ).pipe(Effect.provide(SignOnly.privateKey(keyOf(bob))));
      const chainId = yield* skipped(elsewhere);
      assert.deepStrictEqual([chainId?.reason._tag, chainId?.authority], ["Chain", bob.address]);
      assert.match(chainId!.message, /signed for chain 1, and this is chain 31337/);

      const late = yield* skipped(yield* signedByBob(simple7702.address, { nonce: 4 }));
      assert.strictEqual(late?.reason._tag, "Nonce");
      assert.match(late!.message, /signed for the nonce 4, and 0x[0-9a-f]{40} is at 0/);

      // whoever signs chooses the contract, and the one who pays says which
      const { address } = simple7702;
      assert.strictEqual(yield* Delegation.check(good, { delegate: address }), bob.address);
      const other = yield* skipped(good, { delegate: basic.address }).pipe(counter.provide);
      assert.deepStrictEqual([other?.reason._tag, other?.authority], ["Delegate", bob.address]);
      assert.include(other!.message, `for the contract ${address}, and not for ${basic.address}`);
      assert.deepStrictEqual(counter.requests, []);
      const revoke = yield* signedByBob(Address.zero);
      assert.strictEqual((yield* skipped(revoke, { delegate: address }))?.reason._tag, "Delegate");
      const { zero } = Address;
      assert.strictEqual(yield* Delegation.check(revoke, { delegate: zero }), bob.address);

      // one for every chain is taken here
      const every = yield* signedByBob(simple7702.address, { everyChain: true });
      assert.strictEqual(every.chainId, 0n);
      assert.strictEqual(yield* Delegation.check(every), bob.address);
      // and one of an account that delegates already
      yield* Anvil.setCode(bob.address, Delegation.toCode(basic.address));
      assert.strictEqual(yield* Delegation.check(good), bob.address);

      yield* Anvil.setCode(bob.address, "0x6001");
      assert.strictEqual((yield* skipped(good))?.reason._tag, "Code");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the chain says nothing of one it passes over: the calls run without the code", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const late = yield* signedByBob(probe, { nonce: 4 });
      const receipt = yield* Tx.send(
        { to: bob.address, data: Probe.set(9n) },
        { fields: { authorizationList: [late] } },
      ).pipe(Effect.result);
      // the gas is asked with the list and without it: a node that gives the same is not believed
      assert.strictEqual(receipt._tag, "Success");
      assert.strictEqual(yield* delegateOf(bob.address), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("simulated with its list: one call, and several", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const authorization = yield* signedByBob(probe);
      const options = { from: alice.address, authorizationList: [authorization] };
      const set = { to: bob.address, data: Probe.set(5n) } as const;
      // without the list the account has no code, and the call gives nothing back
      const without = yield* Effect.flip(Tx.simulate([set], { from: alice.address }));
      assert.strictEqual(without._tag, "AbiError");

      const one = yield* Tx.simulate([set], options);
      // it gives the value it replaces
      assert.deepStrictEqual(one.results, [0n]);
      const read = { to: bob.address, data: Probe.value() } as const;
      const both = yield* Tx.simulate([set, read], options);
      assert.deepStrictEqual(both.results, [0n, 5n]);
      const reverted = yield* Effect.flip(
        Tx.simulate([read, { to: bob.address, data: Probe.fail() }], options),
      );
      assert.strictEqual(reverted._tag, "TxReverted");
      assert.deepStrictEqual(reverted._tag === "TxReverted" && reverted.call, 1);
      assert.strictEqual(yield* delegateOf(bob.address), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the list is of one transaction: each call gets the fields that hold it", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const authorization = yield* signedByBob(probe);
      const receipts = yield* Tx.send([pay, { to: bob.address, data: Probe.set(3n) }], {
        fields: [{}, { authorizationList: [authorization] }],
      });
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip1559", "eip7702"],
      );
      assert.strictEqual(yield* Probe(bob.address).value(), 3n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("a simulation with Tx.delegate around it", (it) => {
  const options = { from: alice.address };

  it.effect("runs the calls on an account that has the code: one call, and several", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const set = { to: alice.address, data: Probe.set(5n) } as const;
      const read = { to: alice.address, data: Probe.value() } as const;
      const one = yield* Tx.simulate(set, options).pipe(Tx.delegate(probe));
      // it gives the value it replaces
      assert.deepStrictEqual(one.results, [0n]);
      const several = yield* Tx.simulate([set, read], options).pipe(Tx.delegate(probe));
      assert.deepStrictEqual(several.results, [0n, 5n]);
      const reverted = yield* Effect.flip(
        Tx.simulate({ to: alice.address, data: Probe.fail() }, options).pipe(Tx.delegate(probe)),
      );
      assert.isTrue(reverted._tag === "TxReverted" && reverted.reason instanceof Failed);
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("keeps what else is put on the account, and counts the gas of the authorization", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const read = { to: alice.address, data: Probe.value() } as const;
      const held = { state: { [word(0n)]: word(7n) } };
      const measured = { ...options, method: "simulateV1" } as const;
      const { results, gas } = yield* Tx.simulate(read, {
        ...measured,
        stateOverride: { [alice.address]: held },
      }).pipe(Tx.delegate(probe));
      assert.deepStrictEqual(results, [7n]);
      // the same call, on an account that has the code already
      const already = yield* Tx.simulate(read, {
        ...measured,
        stateOverride: { [alice.address]: { ...held, code: Delegation.toCode(probe) } },
      });
      assert.isAtLeast(Number(gas[0]! - already.gas[0]!), 12_500);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("refuses what no transaction does, and what would lose the code", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const refusal = (call: Call.Call<any, any>, more?: Tx.SimulateOptions) =>
        Tx.simulate(call, { ...options, ...more }).pipe(Tx.delegate(probe), Effect.flip);
      const creation = yield* refusal({ data: "0x6001" });
      assert.strictEqual(creation._tag === "TxUnsupported" && creation.reason._tag, "Creation");
      const executor = yield* refusal(pay, { method: "override" });
      assert.strictEqual(executor._tag === "TxUnsupported" && executor.reason._tag, "Simulation");
      assert.include(executor.message, "which the executor would replace");
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("an estimate with Tx.delegate around it", (it) => {
  const options = { from: alice.address };

  it.effect("is that of the transaction a submit makes, with no authorization in its fields", () =>
    Effect.gen(function* () {
      yield* deployed;
      const estimate = Tx.estimate(batch, options).pipe(Tx.delegate(simple7702.address));
      const [set] = (yield* estimate).fields;
      assert.isFalse("authorizationList" in set!);
      const pending = yield* Tx.submit(batch).pipe(Tx.delegate(simple7702.address));
      const [sent] = pending._tag === "Transactions" ? pending.fields! : [];
      const { authorizationList, nonce: _, ...same } = sent!;
      assert.deepStrictEqual([set, authorizationList?.length], [same, 1]);
      yield* Tx.wait(pending);

      // the fields are for a send: it asks for nothing more, and does what it says
      const before = yield* Eth.getBalance(carol.address, "latest");
      yield* Tx.send(batch, { fields: [set!] }).pipe(Tx.delegate(simple7702.address));
      assert.strictEqual(yield* Eth.getBalance(carol.address, "latest"), before + 3n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("of several calls: the first transaction carries it, and each runs the code", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const set = { to: alice.address, data: Probe.set(7n) } as const;
      const calls = [set, { to: alice.address, data: Probe.set(8n) }] as const;
      const { fields } = yield* Tx.estimate(calls, options).pipe(Tx.delegate(probe));
      const pending = yield* Tx.submit(calls).pipe(Tx.delegate(probe), oneByOne);
      const sent = pending._tag === "Transactions" ? pending.fields! : [];
      assert.deepStrictEqual(
        fields.map(({ gas }) => gas),
        sent.map(({ gas }) => gas),
      );
      yield* Tx.wait(pending);
      assert.strictEqual(yield* Probe(alice.address).value(), 8n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("for an account that cannot pay, and the revert of a call that fails", () =>
    Effect.gen(function* () {
      yield* deployed;
      const probe = yield* deploy(ProbeCode);
      const delegate = Tx.delegate(simple7702.address);
      const cost = yield* Tx.estimate(pay, options).pipe(delegate);
      const reverts = { to: alice.address, data: Probe.fail() };
      const error = yield* Effect.flip(Tx.estimate(reverts, options).pipe(Tx.delegate(probe)));
      assert.isTrue(error._tag === "TxReverted" && error.reason instanceof Failed);
      const creation = yield* Effect.flip(Tx.estimate({ data: "0x6001" }, options).pipe(delegate));
      assert.strictEqual(creation._tag === "TxUnsupported" && creation.reason._tag, "Creation");
      yield* Anvil.setBalance(alice.address, 0n);
      const poor = yield* Tx.estimate(pay, options).pipe(delegate);
      assert.strictEqual(poor.fields[0]!.gas, cost.fields[0]!.gas);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("prices a batch that pays more ether than the account holds", () =>
    Effect.gen(function* () {
      yield* deployed;
      const probe = yield* deploy(ProbeCode);
      const calls = [
        { to: bob.address, value: 3n },
        { to: carol.address, value: 4n },
      ];
      const data = yield* Delegation.simple7702.encode(yield* Effect.forEach(calls, Call.encode));
      const cost = Tx.estimate({ to: alice.address, data }, options).pipe(
        Tx.delegate(simple7702.address),
      );
      const rich = yield* cost;
      // the code of the account reverts, with words of its own: the node refuses nothing
      yield* Anvil.setBalance(alice.address, 5n);
      const poor = yield* cost;
      assert.strictEqual(poor.fields[0].gas, rich.fields[0].gas);

      // a revert that no balance mends is the call's own
      const counter = Counting.make();
      const error = yield* Effect.flip(
        Tx.estimate({ to: alice.address, data: Probe.fail() }, options).pipe(
          Tx.delegate(probe),
          counter.provide,
        ),
      );
      assert.isTrue(error._tag === "TxReverted" && error.reason instanceof Failed);
      // one simulation of each of the two states, with the authorization and without it
      assert.isAtMost(counter.count("eth_estimateGas"), 4);

      // the account delegates already: its batch is priced as the first one was
      yield* Anvil.setBalance(alice.address, 10n ** 18n);
      yield* Delegation.set(simple7702.address);
      const later = Tx.estimate({ to: alice.address, data }, options);
      const { fields } = yield* later;
      yield* Anvil.setBalance(alice.address, 5n);
      assert.strictEqual((yield* later).fields[0].gas, fields[0].gas);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("refuses the types a transaction with an authorization is not of, as a signature", () =>
    Effect.gen(function* () {
      yield* chain;
      const step = Tx.delegate(simple7702.address);
      for (const fields of [
        { gasPrice: 1n },
        { type: "legacy" },
        { type: "eip2930" },
        { type: "eip1559" },
      ] as const) {
        const counter = Counting.make();
        const priced = yield* Effect.flip(
          Tx.estimate(pay, { ...options, fields }).pipe(step, counter.provide),
        );
        const signed = yield* Effect.flip(Signer.signTransaction(pay, { fields }).pipe(step));
        // the words of the signature: a type with no place for the authorization, or a field too many
        assert.deepStrictEqual<unknown>(priced, signed);
        assert.include(priced.message, "is not a field of a transaction of type");
        assert.lengthOf(counter.requests, 0);
      }
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("a submit whose fields give an account its code", (it) => {
  it.effect("calls it at once, as a send does", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const authorizationList = [
        yield* Signer.signAuthorization(probe).pipe(Effect.provide(Signer.privateKey(keyOf(bob)))),
      ];
      const call = Probe(bob.address).set(7n);
      yield* Tx.wait(yield* Tx.submit(call, { fields: { authorizationList } }));
      assert.strictEqual(yield* Probe(bob.address).value(), 7n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("a preview with Tx.delegate around it", (it) => {
  it.effect("says what the batch moves, on an account that has the code", () =>
    Effect.gen(function* () {
      yield* deployed;
      const { changes } = yield* Tx.preview(batch, { from: alice.address }).pipe(
        Tx.delegate(simple7702.address),
      );
      assert.deepStrictEqual(
        changes.map(({ _tag, diff }) => [_tag, diff]),
        [["Ether", -7n]],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("what an authorization cannot be sent with", (it) => {
  /** The failure of a submit with these fields, and what was asked of the node for it. */
  const refusal = (fields: Tx.Fields, call: Call.Call<any, any, any> = pay) =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const error = yield* Effect.flip(Tx.submit(call, { fields })).pipe(counter.provide);
      const asked = counter.requests.map(({ method }) => method).filter((m) => m !== "eth_chainId");
      assert.deepStrictEqual(asked, []);
      return [
        error._tag === "TxUnsupported" || error._tag === "SignerError"
          ? error.reason._tag
          : error._tag,
        error.message,
      ] as const;
    });

  it.effect("is found before the node is asked", () =>
    Effect.gen(function* () {
      yield* deployed;
      const signed = yield* signedByBob(simple7702.address);
      const list = { authorizationList: [signed] };
      const [creation, noPlace] = yield* refusal(list, { data: "0x6001" });
      assert.strictEqual(creation, "Creation");
      assert.match(noPlace, /deploys no contract/);
      const [empty, none] = yield* refusal({ authorizationList: [] });
      assert.strictEqual(empty, "Unknown");
      assert.match(none, /authorizationList/);
      const [legacy, type] = yield* refusal({ ...list, type: "eip1559" });
      assert.strictEqual(legacy, "Unknown");
      assert.match(type, /authorizationList/);
      const [other, chain] = yield* refusal({ authorizationList: [{ ...signed, chainId: 5n }] });
      assert.strictEqual(other, "Signing");
      assert.match(chain, /chain 5/);
      const [nobody] = yield* refusal({ authorizationList: [{ ...signed, yParity: 7 }] });
      assert.strictEqual(nobody, "Signing");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("nor what the chain takes once, or never", () =>
    Effect.gen(function* () {
      yield* deployed;
      const signed = yield* signedByBob(simple7702.address);
      const twice = [signed, yield* signedByBob(basic.address)];
      const [repeated, why] = yield* refusal({ authorizationList: twice });
      assert.strictEqual(repeated, "Signing");
      assert.match(why, /^authorizationList\[1\] is the second of 0x[0-9a-f]{40} at the nonce 0/);
      // one set of fields for two calls: the list would go out in both transactions
      const both = Tx.submit([pay, pay], { fields: { authorizationList: [signed] } });
      const error = yield* Effect.flip(both);
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
      assert.include(
        error.message,
        "authorizationList is of one transaction, and these calls take 2",
      );

      const last = yield* Effect.promise(() =>
        signAuthorization({
          address: simple7702.address,
          chainId: ANVIL,
          // viem writes a number as it is given: this one is past those a number holds
          nonce: (2n ** 64n - 1n) as unknown as number,
          privateKey: bob.hex,
        }),
      );
      const { r, s, yParity } = last;
      const [never, message] = yield* refusal({
        authorizationList: [{ ...signed, nonce: 2n ** 64n - 1n, r, s, yParity: yParity! }],
      });
      assert.strictEqual(never, "Signing");
      assert.match(message, /at the nonce 18446744073709551615, the last there is/);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("nor a deployment with an account that delegates in it", () =>
    Effect.gen(function* () {
      yield* deployed;
      const counter = Counting.make();
      const errors = yield* Effect.all([
        Effect.flip(Tx.send({ data: "0x6001" }).pipe(Tx.delegate(simple7702.address))),
        Effect.flip(
          Signer.signTransaction(
            { data: "0x6001" },
            { fields: { authorizationList: [yield* signedByBob(simple7702.address)] } },
          ),
        ),
      ]).pipe(counter.provide);
      for (const error of errors) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Creation");
      }
      const asked = counter.requests.map(({ method }) => method).filter((m) => m !== "eth_chainId");
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one's own by hand: at the nonce after that of the transaction, which is set", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const own = (at: number) => Signer.signAuthorization(simple7702.address, { nonce: at });
      const authorization = yield* own(nonce + 1);
      const [unset, message] = yield* refusal({ authorizationList: [authorization] });
      assert.strictEqual(unset, "Signing");
      assert.match(message, /Tx\.delegate/);
      const [wrong] = yield* refusal({ authorizationList: [yield* own(nonce)], nonce });
      assert.strictEqual(wrong, "Signing");

      yield* Tx.send(pay, { fields: { authorizationList: [authorization], nonce } });
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
      assert.strictEqual(
        (yield* Tx.submit(pay) as Effect.Effect<Tx.Transactions>).nonces![0],
        nonce + 2,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one's own by hand, and Tx.delegate: that one is signed for the nonce after", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const own = yield* Signer.signAuthorization(simple7702.address, { nonce: nonce + 1 });
      const fields = { authorizationList: [own], nonce };
      yield* Tx.send(pay, { fields }).pipe(Tx.delegate(basic.address));
      // the last one counts, and the chain takes it at its nonce alone
      assert.strictEqual(yield* delegateOf(alice.address), basic.address);
      assert.strictEqual(yield* nonceOf(alice.address), nonce + 3);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

/** A node that takes the field of a call it does not know, and says nothing of it. */
const dropping = Effect.updateService(Transport.Transport, (inner) =>
  Transport.Transport.of({
    request: (method, params) => {
      // eth_estimateGas and eth_simulateV1 alike, however deep the call is
      const known: unknown = JSON.parse(
        JSON.stringify(params ?? [], (name, value: unknown) =>
          name === "authorizationList" ? undefined : value,
        ),
      );
      return inner.request(method, known as Transport.Params);
    },
  }),
);

/** A node that answers this for a call to measure on a state that is pretended. */
const unpretending = (code: number, message: string) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({
      request: (method, params) =>
        method === "eth_estimateGas" && (params as ReadonlyArray<unknown>).length > 2
          ? Effect.fail(RpcError.fromWire({ code, message }))
          : inner.request(method, params),
    }),
  );

/** The authorization bob signs next. */
const again = Effect.map(signedByBob(basic.address), (signed) => ({ authorizationList: [signed] }));

anvil("the gas of a transaction that authorizes", (it) => {
  it.effect("is not that of a node that passes over the list", () =>
    Effect.gen(function* () {
      yield* deployed;
      const nonce = yield* nonceOf(alice.address);
      const send = Tx.send(pay).pipe(Tx.delegate(simple7702.address));
      const several = Tx.send([pay, pay]).pipe(Tx.delegate(simple7702.address));
      // several calls are tried one by one, and the first is refused as it was
      for (const error of [
        yield* Effect.flip(send.pipe(dropping)),
        yield* Effect.flip(several.pipe(dropping)),
      ]) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Gas");
      }
      assert.strictEqual(yield* nonceOf(alice.address), nonce);
      // the nonce is free, and with the gas set nothing is asked of that node
      const receipt = yield* Tx.send(pay, { fields: { gas: 100_000n } }).pipe(
        Tx.delegate(simple7702.address),
        dropping,
      );
      assert.strictEqual(receipt.type, "eip7702");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("nor of one that cannot measure several: a list after another call is not split", () =>
    Effect.gen(function* () {
      yield* deployed;
      const authorization = yield* signedByBob(simple7702.address);
      const nonce = yield* nonceOf(alice.address);
      const list = { authorizationList: [authorization] };
      // the second call may be refused alone too: the first would then be paid for nothing
      const later = Tx.send([pay, pay], { fields: [{}, list] });
      const priced = Tx.send([pay, pay], { fields: [{ gas: 30_000n }, list] });
      const old = Refusing.over({ methods: ["eth_simulateV1"] });
      for (const refused of [later.pipe(old), later.pipe(dropping), priced.pipe(old)]) {
        const error = yield* Effect.flip(refused);
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
      }
      assert.strictEqual(yield* nonceOf(alice.address), nonce);
      // in the first call it is found before anything is sent: such a node may measure it alone
      const receipts = yield* Tx.send([pay, pay], { fields: [list, {}] }).pipe(old);
      const types = receipts.map(({ type }) => type);
      assert.deepStrictEqual(types, ["eip7702", "eip1559"]);
      const delegated = yield* Tx.send([pay, pay]).pipe(Tx.delegate(simple7702.address), old);
      assert.strictEqual(delegated.length, 2);
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
      // and nothing is asked of it when the gas of the second is set
      const set = yield* Tx.send([pay, pay], {
        fields: [{ gas: 30_000n }, { ...(yield* again), gas: 100_000n }],
      }).pipe(old);
      assert.strictEqual(set.length, 2);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect.each([
    // Scroll has EIP-7702, and its node takes two params
    [-32602, "too many arguments, want at most 2", /no gas on a state that is pretended/],
    // Avalanche does not have it, and its node runs the code of such an account as it is written
    [-32000, "invalid opcode: opcode 0xef not defined", /no account delegates on this chain/],
  ] as const)("is not known where the node says %i %s: calls go one by one", ([code, says, why]) =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const counter = Counting.make();
      const node = unpretending(code, says);
      const batch = Tx.send(deposit(kit, 10n), { batch: "atomic" });
      const delegating = Tx.send(pay).pipe(Tx.delegate(simple7702.address));
      const refused = yield* Effect.flip(batch.pipe(node, counter.provide));
      assert.strictEqual(refused._tag === "TxUnsupported" && refused.reason._tag, "Atomic");
      const alone = yield* Effect.flip(delegating.pipe(node, counter.provide));
      assert.strictEqual(alone._tag === "TxUnsupported" && alone.reason._tag, "Gas");
      for (const { message } of [refused, alone]) {
        assert.match(message, why);
        assert.include(message, says);
      }
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      const receipts = yield* Tx.send(deposit(kit, 10n)).pipe(node);
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip1559", "eip1559"],
      );
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("and a batch is not sent on such a node: its calls may go one by one", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const counter = Counting.make();
      const none = Tx.send(deposit(kit, 10n), { batch: "atomic" }).pipe(dropping);
      const error = yield* Effect.flip(none).pipe(counter.provide);
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
      assert.match(error.message, /left them out/);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      const receipts = yield* Tx.send(deposit(kit, 10n)).pipe(dropping);
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip1559", "eip1559"],
      );
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

anvil("a program that signs authorizations", (it) => {
  it.effect("at the next nonce of the account, its waiting transactions counted", () =>
    Effect.gen(function* () {
      yield* deployed;
      const counter = Counting.make();
      yield* Anvil.setNonce(bob.address, 6);
      const authorization = yield* signedByBob(simple7702.address).pipe(counter.provide);
      assert.strictEqual(authorization.nonce, 6n);
      assert.deepStrictEqual(
        counter.requests.map(({ method, params }) => [method, (params as Array<unknown>)[1]]),
        [
          ["eth_chainId", undefined],
          ["eth_getTransactionCount", "pending"],
          ["eth_getCode", "pending"],
        ],
      );
      assert.strictEqual(yield* Signature.recoverAuthorization(authorization), bob.address);
      const silent = Counting.make();
      yield* signedByBob(simple7702.address, { nonce: 0, everyChain: true }).pipe(silent.provide);
      assert.deepStrictEqual(silent.requests, []);
    }),
  );

  it.effect("signs for no address without a contract, which would take the code away", () =>
    Effect.gen(function* () {
      const { address } = simple7702;
      const refused = yield* Effect.flip(signedByBob(address));
      assert(refused._tag === "TxNoContract");
      assert.deepStrictEqual([refused.to, refused.chainId], [address, ANVIL]);
      assert.include(refused.message, "Nothing was signed");
      // the zero address is how an account stops, and the others say that they know
      const counter = Counting.make();
      yield* signedByBob(Address.zero).pipe(counter.provide);
      yield* signedByBob(address, { everyChain: true }).pipe(counter.provide);
      const early = yield* signedByBob(address, { deployedLater: true }).pipe(counter.provide);
      assert.strictEqual(counter.count("eth_getCode"), 0);

      // whoever sends it deploys the contract first
      yield* deployed;
      const fields = { authorizationList: [early] };
      yield* Tx.send({ to: Address.zero }, { fields }).pipe(Effect.provide(Alice));
      assert.strictEqual(yield* delegateOf(bob.address), address);
    }).pipe(quickly),
  );

  it.effect("signs when the node does not say whether there is a contract", () =>
    signedByBob(simple7702.address).pipe(
      Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getCode"
              ? Effect.fail(RpcError.fromWire({ code: -32601, message: "no method eth_getCode" }))
              : inner.request(method, params),
        }),
      ),
      Effect.map(({ address }) => assert.strictEqual(address, simple7702.address)),
    ),
  );

  it.effect("and its key is in nothing it gives", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const key: Redacted.Redacted<Hex.Hex> = keyOf(alice);
      const pending = yield* Tx.submit(pay).pipe(Tx.delegate(simple7702.address));
      yield* Tx.wait(pending);
      const failures = [
        yield* Effect.flip(Tx.send(deposit(kit, CAP + 1n)[1]).pipe(Tx.delegate(basic.address))),
        yield* Effect.flip(Signer.signAuthorization(simple7702.address, { from: bob.address })),
      ];
      const said = JSON.stringify([pending, failures], (_, value: unknown) =>
        typeof value === "bigint" ? `${value}` : value,
      );
      assert.isAbove(said.length, 500);
      assert.notInclude(said, Redacted.value(key).slice(2));
    }).pipe(Effect.provide(Alice), quickly),
  );
});
