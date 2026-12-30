import { expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { concat, hashTypedData, keccak256, pad, toHex } from "viem";
import { Passkey, SmartAccount } from "../../src/erc4337.ts";
import { type Address, Erc20, Err, type Hex, Revert, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { TestBundler, TestPasskey } from "../../src/testing.ts";
import { bytesOf as hashed } from "../../src/safe/hash.ts";
import { Token } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as SmartAccountCode from "../fixtures/contracts/SmartAccount.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Safes from "../harness/safes.ts";
import { halting } from "../harness/transports.ts";
import { quickly, sendNow } from "../tx/kit.ts";
import {
  alice,
  as,
  bob,
  bytesOf,
  carol,
  contractOf,
  dan,
  echo,
  erin,
  Failed,
  nobody,
  Probe,
  safeOf,
} from "./owners.ts";

const ABC = [alice, bob, carol].map(({ address }) => address);
const zero = `0x${"00".repeat(20)}` as Address.Address;
const burner = `0x${"fe".repeat(20)}` as Address.Address;

/** A transaction with other fields, under the hash they have. */
const having = Effect.fnUntraced(function* (
  transaction: Safe.Transaction,
  fields: Partial<Safe.Fields>,
) {
  const changed = { ...transaction, fields: { ...transaction.fields, ...fields } };
  return { ...changed, safeTxHash: yield* Safe.hash(changed) };
});

/** Runs what a Safe of one owner does with calls, and waits for its block. */
const run = Effect.fnUntraced(function* (
  safe: Address.Address,
  calls: ReadonlyArray<Parameters<typeof Safe.prepare>[1][number]>,
) {
  const transaction = yield* Safe.sign(yield* Safe.prepare(safe, calls));
  yield* Tx.wait(yield* Safe.execute(transaction));
  return transaction;
});

anvil("A Safe, one step at a time", (it) => {
  it.effect.each(Safes.versions)("runs what two of three owners signed: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC, threshold: 2 });
      const at = yield* deploy(ProbeCode);
      const probe = Probe(at);

      const prepared = yield* Safe.prepare(safe, [probe.set(7n), { to: nobody, value: 5n }], {
        note: "Sets it to 7",
      });
      expect(prepared).toMatchObject({ safe, chainId: 31337, note: "Sets it to 7" });
      expect(prepared.calls).toEqual([
        { to: at, value: 0n, data: expect.any(String), operation: "call" },
        { to: nobody, value: 5n, data: "0x", operation: "call" },
      ]);
      // the hash of the contract, of this library and of viem are one
      const { fields } = prepared;
      const onChain = yield* Safe.Contract(safe).getTransactionHash(
        fields.to,
        fields.value,
        fields.data,
        1,
        fields.safeTxGas,
        fields.baseGas,
        fields.gasPrice,
        fields.gasToken,
        fields.refundReceiver,
        0n,
      );
      expect(prepared.safeTxHash).toBe(onChain);
      expect(prepared.safeTxHash).toBe(hashTypedData(Safe.typedData(prepared) as never));

      const once = yield* Safe.sign(prepared).pipe(as(bob));
      const twice = yield* Safe.sign(once).pipe(as(alice));
      expect(twice.confirmations.map(({ owner }) => owner)).toEqual([bob.address, alice.address]);
      // an owner who signed already is asked nothing
      expect(yield* Safe.sign(twice).pipe(as(bob))).toEqual(twice);

      expect(yield* Safe.status(once)).toEqual({
        _tag: "Confirming",
        safeTxHash: prepared.safeTxHash,
        nonce: 0,
        required: 2,
        confirmedBy: [bob.address],
        notYet: [alice.address, carol.address],
      });
      expect((yield* Safe.status(twice))._tag).toBe("Confirmed");

      // who pays is no owner
      const pending = yield* Safe.execute(twice).pipe(as(Safes.stranger));
      const [receipt] = yield* Tx.wait(pending).pipe(as(Safes.stranger));
      expect(yield* probe.value()).toBe(7n);
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(5n);
      expect(yield* Safe.status(twice)).toMatchObject({
        _tag: "Executed",
        hash: receipt!.transactionHash,
      });
      // from the hash alone, for a transaction that no queue has
      expect(yield* Safe.status(prepared)).toMatchObject({ _tag: "Executed", confirmedBy: [] });
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("takes the approval of every kind of owner: %s", (version) =>
    Effect.gen(function* () {
      // the owner that is a contract is a Safe itself
      const { safe: parent } = yield* Safes.make({ version, owners: [carol.address], salt: 1n });
      const owners = [alice.address, bob.address, parent, dan.address, erin.address];
      const { safe } = yield* Safes.make({ version, owners, threshold: 5 });
      const probe = Probe(yield* deploy(ProbeCode));
      const prepared = yield* Safe.prepare(safe, [probe.set(9n)]);
      const { safeTxHash } = prepared;
      const bytes = yield* Effect.fromResult(hashed(prepared));

      // a key, with typed data
      const signed = yield* Safe.sign(prepared).pipe(as(alice));
      // a key, with personal_sign: its `v` is 4 more
      const personal = yield* Effect.promise(() =>
        bob.viem.signMessage({ message: { raw: safeTxHash } }),
      );
      const v = Number.parseInt(personal.slice(-2), 16) + 4;
      // a contract: before 1.5.0 it is shown the bytes, and from 1.5.0 their hash
      const contract = yield* Effect.promise(() =>
        carol.viem.signTypedData(
          Safe.messageTypedData({
            safe: parent,
            chainId: 31337,
            digest: (version === "1.5.0" ? safeTxHash : bytes) as never,
          }) as never,
        ),
      );
      const transaction: Safe.Transaction = {
        ...signed,
        confirmations: [
          ...signed.confirmations,
          { owner: bob.address, signature: `${personal.slice(0, -2)}${v.toString(16)}` as Hex.Hex },
          { owner: parent, signature: contract as Hex.Hex, contract: true },
        ],
      };
      expect(yield* Safe.status(transaction)).toMatchObject({
        _tag: "Confirming",
        confirmedBy: [alice.address, bob.address, parent],
        notYet: [dan.address, erin.address],
      });

      // a hash approved on chain
      const approving = Tx.submit(Safe.Contract(safe).approveHash(safeTxHash));
      yield* Effect.flatMap(approving, (pending) => Tx.wait(pending)).pipe(as(dan));
      expect(yield* Safe.status(transaction)).toMatchObject({
        _tag: "Confirming",
        notYet: [erin.address],
      });
      const early = yield* Effect.flip(Safe.execute(transaction).pipe(as(Safes.stranger)));
      expect(early).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotEnough" } });
      expect(early.message).toContain(erin.address);

      // and the one who sends it, when they say so
      yield* Effect.flatMap(Safe.execute(transaction, { approve: true }), (pending) =>
        Tx.wait(pending),
      ).pipe(as(erin));
      expect(yield* probe.value()).toBe(9n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("signs with a contract that owns the Safe, from 1.5.0", () =>
    Effect.gen(function* () {
      const account = yield* deploy(SmartAccountCode, carol.address);
      const { safe } = yield* Safes.make({ version: "1.5.0", owners: [account] });
      const prepared = yield* Safe.prepare(safe, [{ to: nobody, value: 1n }]);
      const signed = yield* Safe.sign(prepared).pipe(Effect.provide(contractOf(account, carol)));
      expect(signed.confirmations).toMatchObject([{ owner: account, contract: true }]);
      yield* Effect.flatMap(Safe.execute(signed), (pending) => Tx.wait(pending)).pipe(
        as(Safes.stranger),
      );
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(1n);

      // the signature of a key that is not the one of the contract goes nowhere
      const again = yield* Safe.prepare(safe, [{ to: nobody, value: 1n }]);
      expect(
        yield* Effect.flip(Safe.sign(again).pipe(Effect.provide(contractOf(account, bob)))),
      ).toMatchObject({
        reason: { _tag: "Signature" },
      });
    }).pipe(quickly),
  );

  it.effect.each(["1.3.0", "1.4.1"] as const)(
    "asks nothing of a contract that owns a Safe that cannot check it: %s",
    (version) =>
      Effect.gen(function* () {
        const account = yield* deploy(SmartAccountCode, carol.address);
        const { safe } = yield* Safes.make({ version, owners: [account] });
        const prepared = yield* Safe.prepare(safe, [{ to: nobody, value: 1n }]);
        const refused = yield* Effect.flip(
          Safe.sign(prepared).pipe(Effect.provide(contractOf(account))),
        );
        expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Contract" } });
        expect(refused.message).toContain("approveHash");
      }),
  );

  it.effect.each(Safes.versions)(
    "takes no signature from an owner that answers what it is asked, or crashes: %s",
    (version) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ version, owners: [nobody, alice.address] });
        const prepared = yield* Safe.prepare(safe, []);
        const transaction = {
          ...prepared,
          confirmations: [{ owner: nobody, signature: "0x01" as Hex.Hex, contract: true }],
        };
        for (const code of [echo, "0xfe"] as const) {
          yield* Anvil.setCode(nobody, code);
          expect(yield* Safe.status(transaction)).toMatchObject({
            _tag: "Confirming",
            confirmedBy: [],
          });
          expect(
            yield* Effect.flip(Safe.execute(transaction).pipe(as(Safes.stranger))),
          ).toMatchObject({ reason: { _tag: "NotEnough" } });
        }
      }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("counts the signatures of its owners only, one of each", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const prepared = yield* Safe.prepare(safe, []);
      const signed = yield* Safe.sign(prepared).pipe(as(alice));
      const [own] = signed.confirmations as [Safe.Confirmation];
      const other = yield* Effect.promise(() =>
        dan.viem.signTypedData(Safe.typedData(prepared) as never),
      );
      const transaction = {
        ...prepared,
        confirmations: [
          { owner: dan.address, signature: other as Hex.Hex },
          { owner: bob.address, signature: other as Hex.Hex },
          { owner: carol.address, signature: own.signature },
          own,
          own,
        ],
      };
      expect(yield* Safe.status(transaction)).toMatchObject({
        _tag: "Confirming",
        confirmedBy: [alice.address],
      });
      expect(yield* Effect.flip(Safe.execute(transaction).pipe(as(Safes.stranger)))).toMatchObject({
        reason: { _tag: "NotEnough" },
      });
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("runs nothing that no owner signed, whoever sends it", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const prepared = yield* Safe.prepare(safe, [{ to: nobody, value: 1n }]);
      const refused = yield* Effect.flip(Safe.execute(prepared).pipe(as(alice)));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotEnough" } });
      expect(refused.message).toContain("Safe.sign");
    }),
  );

  it.effect("signs and runs nothing whose fields are not what it says", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const prepared = yield* Safe.prepare(safe, [{ to: nobody, value: 1n }]);
      const signed = yield* Safe.sign(prepared).pipe(as(alice));
      const more = { ...prepared.fields, value: 10n ** 18n };
      const lies: ReadonlyArray<Safe.Transaction> = [
        // other fields under the hash an owner knows
        { ...signed, fields: more },
        // other fields and their hash, with the calls an owner knows
        yield* having(signed, { value: 10n ** 18n }),
        // a hash that is no hash of it
        { ...signed, safeTxHash: `0x${"ab".repeat(32)}` as never },
        { ...signed, calls: [] },
        { ...signed, calls: [...signed.calls, signed.calls[0]!] },
      ];
      for (const lie of lies) {
        const asked = [
          Safe.sign(lie).pipe(as(bob)),
          Safe.execute(lie).pipe(as(bob)),
          Safe.propose(lie),
          Safe.status(lie),
        ];
        for (const refused of asked) {
          expect(yield* Effect.flip(refused as Effect.Effect<unknown, unknown>)).toMatchObject({
            _tag: "SafeError",
            reason: { _tag: "Mismatch" },
          });
        }
      }
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("runs its transactions in order", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const later = yield* Safe.sign(yield* Safe.prepare(safe, [], { nonce: 1 }));
      const early = yield* Effect.flip(Safe.execute(later));
      expect(early).toMatchObject({ reason: { _tag: "Nonce" } });
      expect(early.message).toContain("the nonce 0 comes before");

      yield* run(safe, []);
      yield* Tx.wait(yield* Safe.execute(later));
      expect(yield* Effect.flip(Safe.execute(later))).toMatchObject({ reason: { _tag: "Nonce" } });
      expect(yield* Effect.flip(Safe.prepare(safe, [], { nonce: 1 }))).toMatchObject({
        reason: { _tag: "Nonce" },
      });
    }).pipe(quickly, as(alice)),
  );

  it.effect("says what a Safe holds, when it has not the ether for its calls", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const probe = Probe(yield* deploy(ProbeCode));
      yield* Anvil.setBalance(safe, 35n * 10n ** 17n);
      const pay = (value: bigint) => ({ to: nobody, value: value * 10n ** 18n });
      const lacks = { _tag: "SignerError", reason: { _tag: "InsufficientFunds" } };
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n), pay(3n)]));
      const failure = yield* Effect.flip(Safe.execute(signed));
      expect(failure).toMatchObject(lacks);
      expect(failure.message).toContain("holds 3.5 ether, and this transaction sends 4 ether");
      // the Safe as the signer of a program
      const sent = Tx.submit(pay(4n)).pipe(
        Effect.provide(safeOf(safe, alice)),
        Effect.provide(SafeQueue.memory),
      );
      expect(yield* Effect.flip(sent)).toMatchObject(lacks);
      // a call before may bring some in: what fails is said as it is
      const mixed = yield* Safe.sign(yield* Safe.prepare(safe, [probe.fail(), pay(4n)]));
      expect(yield* Effect.flip(Safe.execute(mixed))).toMatchObject({ _tag: "TxReverted" });
      // what it sends itself it still holds: only the rest is said to be too much
      const itself = (value: bigint) => ({ ...pay(value), to: safe });
      const both = yield* Safe.sign(yield* Safe.prepare(safe, [itself(2n), pay(3n)]));
      expect(yield* Effect.flip(Safe.execute(both).pipe(halting))).toMatchObject({
        _tag: "TxReverted",
        cause: { message: "EVM error StackUnderflow" },
      });
      const more = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n), itself(3n), pay(1n)]));
      const over = yield* Effect.flip(Safe.execute(more));
      expect(over).toMatchObject(lacks);
      expect(over.message).toContain("holds 3.5 ether, and this transaction sends 4 ether");
    }).pipe(as(alice)),
  );

  it.effect.each(Safes.versions)("names the call that reverts, and why: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const probe = Probe(yield* deploy(ProbeCode));
      const one = yield* Safe.sign(yield* Safe.prepare(safe, [probe.fail()]));
      const alone = yield* Effect.flip(Safe.execute(one));
      expect(alone).toMatchObject({ _tag: "TxReverted", call: 0 });
      const several = yield* Safe.sign(
        yield* Safe.prepare(safe, [probe.set(3n), { to: nobody }, probe.fail()]),
      );
      const reverted = yield* Effect.flip(Safe.execute(several));
      expect(reverted).toMatchObject({ _tag: "TxReverted", call: 2 });
      // its data, for the errors of a contract the program knows
      const { reason } = reverted as Tx.Reverted<never> & { readonly reason: Revert.Unknown };
      expect(reason).toMatchObject({ _tag: "RevertUnknown" });
      expect(Err.decode([Failed], reason.data!)).toMatchObject({ sender: safe, value: 3n });
      // one that takes all the gas and says nothing, as the `assert` of an old contract
      yield* Anvil.setCode(burner, "0xfe");
      const burns = yield* Safe.sign(
        yield* Safe.prepare(safe, [probe.set(3n), { to: burner }, { to: nobody }]),
      );
      const burnt = yield* Effect.flip(Safe.execute(burns));
      expect(burnt).toMatchObject({ _tag: "TxReverted", call: 1 });
      expect(burnt.message).toMatch(/reverted without data \(the node said: .*opcode/i);
      // no call of it fails alone: what the node says of the whole
      const fine = yield* Safe.sign(yield* Safe.prepare(safe, [probe.set(3n)]));
      const whole = yield* Effect.flip(Safe.execute(fine).pipe(halting));
      expect(whole).toMatchObject({
        _tag: "TxReverted",
        cause: { message: "EVM error StackUnderflow" },
      });
      expect(yield* probe.value()).toBe(0n);
    }).pipe(as(alice)),
  );

  it.effect.each(Safes.versions)(
    "says that the calls failed when the nonce is used: %s",
    (version) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ version, owners: ABC });
        const probe = Probe(yield* deploy(ProbeCode));
        const prepared = yield* Safe.prepare(safe, [probe.fail()]);
        const signed = yield* Safe.sign(yield* having(prepared, { safeTxGas: 60_000n }));
        const left = yield* Safe.propose(signed);
        // sent by hand: `Safe.execute` runs it first, and does not send it
        const data = yield* bytesOf(signed);
        const receipt = yield* sendNow(alice.address, { to: safe, data });
        expect(receipt!.status).toBe("success");
        // who waits for what the Safe did is told so, whatever the receipt says
        const waited = Tx.wait(left).pipe(Effect.provide(Safe.signer(safe)));
        expect(yield* Effect.flip(waited)).toMatchObject({ _tag: "TxReverted" });
        // the chain alone says a success: the signer says what it knows more
        const status = Signer.Sender.use((sender) => sender.status(left));
        expect(yield* status.pipe(Effect.provide(Safe.signer(safe)))).toEqual({
          _tag: "Reverted",
          hashes: [receipt!.transactionHash],
          data: "0x",
        });
        expect(yield* Safe.status(signed)).toMatchObject({
          _tag: "Failed",
          hash: receipt!.transactionHash,
        });
        expect((yield* Safe.info(safe)).nonce).toBe(1);
      }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)(
    "pays no more than the refund it is described with: %s",
    (version) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ version, owners: ABC });
        const token = yield* deploy(TokenCode);
        yield* sendNow(alice.address, { to: token, data: Token.mint(safe, 10n ** 30n) });
        const probe = Probe(yield* deploy(ProbeCode));
        const fresh = `0x${"f1".repeat(20)}` as Address.Address;
        const inToken = { gasToken: token, refundReceiver: nobody, gasPrice: 7n };
        const refunds: ReadonlyArray<
          readonly [Parameters<typeof Safe.prepare>[1][number], Partial<Safe.Fields>]
        > = [
          // the calls have no gas at all, and the refund is paid
          [probe.set(5n), { ...inToken, baseGas: 500_000n }],
          // an account that is not there yet: what costs the most to call
          [{ to: fresh, value: 1n }, inToken],
          // calls that take all the gas they are given
          [probe.set(5n), { ...inToken, safeTxGas: 60_000n }],
          [
            { to: nobody, value: 1n },
            { gasPrice: 1_000n, baseGas: 21_000n },
          ],
        ];
        for (const [call, fields] of refunds) {
          const transaction = yield* having(yield* Safe.prepare(safe, [call]), fields);
          const last = Safe.describe(transaction).at(-1)!;
          const held =
            fields.gasToken === undefined
              ? Eth.getBalance(safe, "latest")
              : Erc20(token).balanceOf(safe);
          const before = yield* held;
          const signed = yield* Safe.sign(transaction, { refund: true });
          // by hand: the Safe pays also for calls that fail, which `Safe.execute` does not send
          const data = yield* bytesOf(signed);
          const { address: from } = alice;
          yield* Eth.sendTransactionSync({ from, to: safe, data, gas: 1_000_000n });
          const paid = before - (yield* held);
          expect(paid).toBeGreaterThan(0n);
          expect(last).toMatchObject({ _tag: "Refund" });
          expect(paid).toBeLessThanOrEqual((last as Safe.Refund).atMost);
        }
      }).pipe(quickly, as(alice)),
  );

  it.effect.each(Safes.versions)("rejects a transaction with another of its nonce: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const prepared = yield* Safe.sign(yield* Safe.prepare(safe, [{ to: nobody, value: 1n }]));
      yield* Safe.propose(prepared);
      const rejection = yield* Safe.rejection(prepared);
      expect(rejection.fields).toMatchObject({ to: safe, value: 0n, data: "0x", nonce: 0 });
      expect(rejection.confirmations).toEqual([]);
      yield* Tx.wait(yield* Safe.execute(yield* Safe.sign(rejection)));
      expect(yield* Safe.status(rejection)).toMatchObject({ _tag: "Executed" });
      // nobody is asked to sign or execute it, and it is said to be dead ten blocks later
      expect(yield* Safe.status(prepared)).toMatchObject({ _tag: "NonceUsed" });
      expect(yield* Safe.waiting(safe)).toEqual([]);
      // a Safe that was not there ten blocks ago too
      yield* Anvil.mine(5);
      expect(yield* Safe.status(prepared)).toMatchObject({ _tag: "NonceUsed" });
      yield* Anvil.mine(5);
      expect(yield* Safe.status(prepared)).toMatchObject({ _tag: "Replaced" });
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(0n);
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("reads all of a Safe: %s", (version) =>
    Effect.gen(function* () {
      const { safe, contracts } = yield* Safes.make({ version, owners: ABC });
      const self = Safe.Contract(safe);
      expect(yield* Safe.info(safe)).toEqual({
        address: safe,
        chainId: 31337,
        version,
        owners: ABC,
        threshold: 1,
        nonce: 0,
        modules: [],
        fallbackHandler: contracts.handler,
      });
      // more modules than the contract gives at once, the last one enabled first
      const modules = Array.from(
        { length: 101 },
        (_, index) => `0x${(index + 16).toString(16).padStart(40, "0")}` as Address.Address,
      );
      yield* run(
        safe,
        modules.map((module) => self.enableModule(module)),
      );
      const newest = modules.toReversed();
      expect((yield* Safe.info(safe)).modules).toEqual(newest);

      // what the lists of the contract ask for
      const third = newest[2]!;
      yield* run(safe, [
        self.disableModule(yield* Safe.previous(newest, third), third),
        self.disableModule(yield* Safe.previous(newest, newest[0]!), newest[0]!),
        self.removeOwner(yield* Safe.previous(ABC, bob.address), bob.address, 2n),
        self.setFallbackHandler(zero),
      ]);
      const after = yield* Safe.info(safe);
      expect(after).toMatchObject({
        threshold: 2,
        nonce: 2,
        owners: [alice, carol].map(({ address }) => address),
      });
      expect(after.modules).toEqual(newest.filter((_, index) => index !== 0 && index !== 2));
      expect(after.fallbackHandler).toBeUndefined();
      expect(yield* Effect.flip(Safe.previous(ABC, dan.address))).toMatchObject({
        reason: { _tag: "Setup" },
      });
    }).pipe(quickly, as(alice)),
  );

  it.effect("says which contract guards a Safe", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      // the slot the contract keeps it in
      const slot = keccak256(toHex("guard_manager.guard.address"));
      yield* Anvil.setStorageAt(safe, slot, pad(nobody));
      expect(yield* Safe.info(safe)).toMatchObject({ guard: nobody });
    }),
  );

  it.effect("gives up on a contract whose list of modules has no end", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const modules = Array.from({ length: 50 }, (_, index) => pad(toHex(index + 16)));
      // each module leads to the next one, and the last one to the first
      for (const [index, module] of [pad("0x1"), ...modules].entries()) {
        const slot = keccak256(concat([module, pad("0x1")]));
        yield* Anvil.setStorageAt(safe, slot, modules[index] ?? modules[0]!);
      }
      const node = Counting.make();
      const refused = yield* Effect.flip(Safe.info(safe).pipe(node.provide));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotASafe" } });
      expect(refused.message).toContain("more than 1000 modules");
      expect(node.count("eth_call")).toBeLessThanOrEqual(21);
    }),
  );

  it.effect("says that an address is no Safe", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const { singleton } = yield* Safes.published("1.4.1");
      // no code, another contract, and the code every Safe runs, which has no owner
      for (const address of [nobody, probe, singleton]) {
        const asked = [Safe.info(address), Safe.prepare(address, [])] as ReadonlyArray<
          Effect.Effect<unknown, unknown, any>
        >;
        for (const refused of asked) {
          const error = yield* Effect.flip(refused as Effect.Effect<unknown, unknown>);
          expect(error).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotASafe" } });
          expect((error as Error).message).toContain(address);
        }
      }
    }),
  );

  it.effect("runs several calls with the MultiSend of another version, or says there is none", () =>
    Effect.gen(function* () {
      const several = [
        { to: nobody, value: 1n },
        { to: nobody, value: 2n },
      ];
      const { safe } = yield* Safes.make({ owners: ABC, missing: ["multiSendCallOnly"] });
      expect(yield* Effect.flip(Safe.prepare(safe, several))).toMatchObject({
        reason: { _tag: "NoMultiSend" },
      });
      yield* Safes.published("1.3.0");
      yield* run(safe, several);
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(3n);
    }).pipe(quickly, as(alice)),
  );

  it.effect("creates no contract, and signs nothing for another chain", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const created = yield* Effect.flip(Safe.prepare(safe, [{ data: ProbeCode.creation }]));
      expect(created).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Creation" } });
      // what the types refuse, in a program that has none
      const empty = Safe.prepare(safe, []);
      const untyped = Safe.prepare as (safe: string, calls: unknown) => typeof empty;
      for (const [reason, call] of [
        ["Read", Erc20(nobody).balanceOf(safe)],
        ["Creation", { value: 1n }],
      ] as const) {
        const refused = yield* Effect.flip(untyped(safe, [call]));
        expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: reason } });
      }

      const prepared = yield* Safe.prepare(safe, []);
      const elsewhere = { ...prepared, chainId: 1 };
      const moved = { ...elsewhere, safeTxHash: yield* Safe.hash(elsewhere) };
      for (const refused of [Safe.sign(moved), Safe.execute(moved)]) {
        expect(yield* Effect.flip(refused as Effect.Effect<unknown, unknown, never>)).toMatchObject(
          {
            _tag: "TransportUnknownChain",
          },
        );
      }
    }).pipe(as(alice)),
  );

  it.effect("signs with the owner it is told, and says who can", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const prepared = yield* Safe.prepare(safe, []);
      const refused = yield* Effect.flip(Safe.sign(prepared).pipe(as(dan)));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotAnOwner" } });
      expect(refused.message).toContain(alice.address);
      expect(
        yield* Effect.flip(Safe.sign(prepared, { owner: bob.address }).pipe(as(alice))),
      ).toMatchObject({ reason: { _tag: "NotAnOwner" } });
    }),
  );

  it.effect.each([
    [
      "1.4.1",
      "is a contract, and a Safe of version 1.4.1 takes no signature that",
      "with Safe.Contract(safe).approveHash(safeTxHash)",
    ],
    [
      "1.5.0",
      "is a smart account that is not deployed yet",
      "send a transaction with it first, then sign again",
    ],
  ] as const)("says what an owner that is not deployed yet can do: %s", ([version, why, what]) =>
    Effect.gen(function* () {
      const passkey = SmartAccount.coinbasePasskey(yield* Passkey.create({ name: "Ada" }));
      const { address } = yield* passkey;
      const Ada = SmartAccount.signer(passkey).pipe(Layer.provide(TestBundler.layer()));
      const { safe } = yield* Safes.make({ version, owners: [address] });
      const refused = yield* Safe.prepare(safe, []).pipe(
        Effect.flatMap(Safe.sign),
        Effect.provide(Ada),
        Effect.flip,
      );
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Contract" } });
      expect(refused.message).toContain(`${address} ${why}`);
      expect(refused.message).toContain(what);
    }).pipe(Effect.provide(TestPasskey.layer())),
  );
});
