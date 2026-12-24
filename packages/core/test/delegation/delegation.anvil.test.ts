import { assert } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { signAuthorization } from "viem/accounts";
import {
  type Address,
  Call,
  Delegation,
  type Hex,
  Signature,
  Signer,
  Signing,
  Transaction,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, type Authorization, Eth } from "../../src/rpc.ts";
import { Failed, Probe } from "../contract/definitions.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf } from "../signer/local/kit.ts";
import { CAP, quickly } from "../tx/kit.ts";
import { chain, delegateOf, deposit, found } from "./kit.ts";

const nonceOf = (account: Address.Address) => Eth.getTransactionCount(account, "latest");
const pay = { to: carol.address, value: 1n };

anvil("an account that delegates", (it) => {
  it.effect("Delegation.set and revoke: one transaction each, that does nothing else", () =>
    Effect.gen(function* () {
      yield* chain;
      const nonce = yield* nonceOf(alice.address);
      const receipt = yield* Delegation.set(simple7702.address);
      assert.deepStrictEqual([receipt.status, receipt.type], ["success", "eip7702"]);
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

  it.effect("Delegation.of, at a block: what it was then", () =>
    Effect.gen(function* () {
      yield* chain;
      const before = yield* Eth.blockNumber();
      yield* Delegation.set(simple7702.address);
      const at = yield* Delegation.of(alice.address).pipe(Call.block(before));
      assert.strictEqual(at._tag, "None");
      // a contract delegates to nothing
      assert.strictEqual(yield* delegateOf(simple7702.address), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Tx.delegate: with the calls, in the first transaction only", () =>
    Effect.gen(function* () {
      yield* chain;
      const nonce = yield* nonceOf(alice.address);
      const receipts = yield* Tx.send([pay, pay]).pipe(Tx.delegate(simple7702.address));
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

  it.effect("and one that is mined says why: it is run again with its authorizations", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const call = { to: alice.address, data: Probe.fail() };
      const send = Tx.send(call, { fields: { gas: 200_000n } }).pipe(Tx.delegate(probe));
      const error = yield* Effect.flip(send);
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
      yield* chain;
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

const word = (value: bigint) => `0x${value.toString(16).padStart(64, "0")}`;

/** Bob signs that they take the code of a contract, and hands it to whoever sends it. */
const signedByBob = (
  delegate: Address.Address,
  options?: { readonly nonce?: number; readonly everyChain?: boolean },
) =>
  Signer.signAuthorization(delegate, options).pipe(Effect.provide(Signing.privateKey(keyOf(bob))));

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
      yield* chain;
      const skipped = (authorization: Authorization.Authorization) =>
        Effect.map(Effect.flip(Delegation.check(authorization)), (error) => {
          assert.strictEqual(error._tag, "DelegationSkipped");
          return error._tag === "DelegationSkipped"
            ? { reason: error.reason, authority: error.authority, message: error.message }
            : undefined;
        });
      const good = yield* signedByBob(simple7702.address);
      const counter = Counting.make();

      const unsigned = yield* skipped({ ...good, yParity: 2 }).pipe(counter.provide);
      assert.deepStrictEqual(unsigned, {
        reason: "signature",
        authority: undefined,
        message: "yParity is neither 0 nor 1: 2",
      });
      // nothing is asked of a node for that one
      assert.deepStrictEqual(counter.requests, []);

      const elsewhere = yield* Signer.Authorizer.use((authorizer) =>
        authorizer.signAuthorization(bob.address, { address: good.address, nonce: 0, chainId: 1 }),
      ).pipe(Effect.provide(Signing.privateKey(keyOf(bob))));
      const chainId = yield* skipped(elsewhere);
      assert.deepStrictEqual([chainId?.reason, chainId?.authority], ["chain", bob.address]);
      assert.match(chainId!.message, /signed for chain 1, and this is chain 31337/);

      const late = yield* skipped(yield* signedByBob(simple7702.address, { nonce: 4 }));
      assert.strictEqual(late?.reason, "nonce");
      assert.match(late!.message, /signed for the nonce 4, and 0x[0-9a-f]{40} is at 0/);

      // one for every chain is taken here
      const every = yield* signedByBob(simple7702.address, { everyChain: true });
      assert.strictEqual(every.chainId, 0n);
      assert.strictEqual(yield* Delegation.check(every), bob.address);
      // and one of an account that delegates already
      yield* Anvil.setCode(bob.address, Delegation.toCode(basic.address));
      assert.strictEqual(yield* Delegation.check(good), bob.address);

      yield* Anvil.setCode(bob.address, "0x6001");
      assert.strictEqual((yield* skipped(good))?.reason, "code");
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

anvil("what an authorization cannot be sent with", (it) => {
  /** The failure of a submit with these fields, and what was asked of the node for it. */
  const refusal = (fields: Tx.Fields, call: Call.Call<any, any, any> = pay) =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const error = yield* Effect.flip(Tx.submit(call, { fields })).pipe(counter.provide);
      const asked = counter.requests.map(({ method }) => method).filter((m) => m !== "eth_chainId");
      assert.deepStrictEqual(asked, []);
      return [
        error._tag === "TxUnsupported" || error._tag === "SignerError" ? error.reason : error._tag,
        error.message,
      ] as const;
    });

  it.effect("is found before the node is asked", () =>
    Effect.gen(function* () {
      const signed = yield* signedByBob(simple7702.address);
      const list = { authorizationList: [signed] };
      const [creation, noPlace] = yield* refusal(list, { data: "0x6001" });
      assert.strictEqual(creation, "creation");
      assert.match(noPlace, /deploys no contract/);
      const [empty, none] = yield* refusal({ authorizationList: [] });
      assert.strictEqual(empty, "Unknown");
      assert.match(none, /authorizationList/);
      const [legacy, type] = yield* refusal({ ...list, type: "eip1559" });
      assert.strictEqual(legacy, "Unknown");
      assert.match(type, /authorizationList/);
      const [other, chain] = yield* refusal({ authorizationList: [{ ...signed, chainId: 5n }] });
      assert.strictEqual(other, "signing");
      assert.match(chain, /chain 5/);
      const [nobody] = yield* refusal({ authorizationList: [{ ...signed, yParity: 7 }] });
      assert.strictEqual(nobody, "signing");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("nor a deployment with an account that delegates in it", () =>
    Effect.gen(function* () {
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
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "creation");
      }
      const asked = counter.requests.map(({ method }) => method).filter((m) => m !== "eth_chainId");
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one's own by hand: at the nonce after that of the transaction, which is set", () =>
    Effect.gen(function* () {
      yield* chain;
      const nonce = yield* nonceOf(alice.address);
      const own = (at: number) => Signer.signAuthorization(simple7702.address, { nonce: at });
      const authorization = yield* own(nonce + 1);
      const [unset, message] = yield* refusal({ authorizationList: [authorization] });
      assert.strictEqual(unset, "signing");
      assert.match(message, /Tx\.delegate/);
      const [wrong] = yield* refusal({ authorizationList: [yield* own(nonce)], nonce });
      assert.strictEqual(wrong, "signing");

      yield* Tx.send(pay, { fields: { authorizationList: [authorization], nonce } });
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
      assert.strictEqual(
        (yield* Tx.submit(pay) as Effect.Effect<Tx.Transactions>).nonces![0],
        nonce + 2,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});

/** A node that takes the field of a call it does not know, and says nothing of it. */
const dropping = Effect.updateService(Transport.Transport, (inner) =>
  Transport.Transport.of({
    request: (method, params) => {
      if (method !== "eth_estimateGas") return inner.request(method, params);
      const [request, ...rest] = params as ReadonlyArray<Record<string, unknown>>;
      const { authorizationList: _list, ...known } = request!;
      return inner.request(method, [known, ...rest]);
    },
  }),
);

anvil("the gas of a transaction that authorizes", (it) => {
  it.effect("is not that of a node that passes over the list", () =>
    Effect.gen(function* () {
      yield* chain;
      const nonce = yield* nonceOf(alice.address);
      const send = Tx.send(pay).pipe(Tx.delegate(simple7702.address));
      const error = yield* Effect.flip(send.pipe(dropping));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "gas");
      assert.strictEqual(yield* nonceOf(alice.address), nonce);
      // the nonce is free, and with the gas set nothing is asked of that node
      const receipt = yield* Tx.send(pay, { fields: { gas: 100_000n } }).pipe(
        Tx.delegate(simple7702.address),
        dropping,
      );
      assert.strictEqual(receipt.type, "eip7702");
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("a program that signs authorizations", (it) => {
  it.effect("at the next nonce of the account, its waiting transactions counted", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      yield* Anvil.setNonce(bob.address, 6);
      const authorization = yield* signedByBob(simple7702.address).pipe(counter.provide);
      assert.strictEqual(authorization.nonce, 6n);
      assert.deepStrictEqual(
        counter.requests.map(({ method, params }) => [method, (params as Array<unknown>)[1]]),
        [
          ["eth_chainId", undefined],
          ["eth_getTransactionCount", "pending"],
        ],
      );
      assert.strictEqual(yield* Signature.recoverAuthorization(authorization), bob.address);
      const silent = Counting.make();
      yield* signedByBob(simple7702.address, { nonce: 0, everyChain: true }).pipe(silent.provide);
      assert.deepStrictEqual(silent.requests, []);
    }),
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
