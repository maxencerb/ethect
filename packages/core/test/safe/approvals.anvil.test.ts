/** What an owner approves: nothing they were not shown, and nothing by accident. */
import { expect } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { type Address, type Hex, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { multiSendCallOnly } from "../../src/safe/deployments.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as SmartAccountCode from "../fixtures/contracts/SmartAccount.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Safes from "../harness/safes.ts";
import { quickly } from "../tx/kit.ts";
import {
  alice,
  as,
  bob,
  carol,
  contractOf,
  counted,
  dan,
  nobody,
  Probe,
  safeOf,
  signerOf,
} from "./owners.ts";

const ABC = [alice, bob, carol].map(({ address }) => address);
const pay = (value: bigint) => ({ to: nobody, value });

/** A transaction with other fields, under the hash they have. */
const having = Effect.fnUntraced(function* (
  transaction: Safe.Transaction,
  fields: Partial<Safe.Fields>,
) {
  const changed = { ...transaction, fields: { ...transaction.fields, ...fields } };
  return { ...changed, safeTxHash: yield* Safe.hash(changed) };
});

/** The signature of an owner, made by viem: nothing of this library looks at what is signed. */
const unseen = Effect.fnUntraced(function* (
  { address, viem }: typeof alice,
  transaction: Safe.Transaction,
) {
  const signature = yield* Effect.promise(
    () => viem.signTypedData(Safe.typedData(transaction) as never) as Promise<Hex.Hex>,
  );
  const confirmations = [...transaction.confirmations, { owner: address, signature }];
  return { ...transaction, confirmations };
});

const waited = (sent: Effect.Effect<Tx.Pending, any, any>) =>
  Effect.flatMap(sent as Effect.Effect<Tx.Pending>, (pending) => Tx.wait(pending));

/** A node that is too busy for a method, or for the calls of it that start with `of`. */
const away = (method: string, { of = "" }: { readonly of?: string }) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({
      request: (asked, params) =>
        asked === method && JSON.stringify(params).includes(of)
          ? Effect.fail(RpcError.fromWire({ code: -32000, message: "too busy" }))
          : inner.request(asked, params),
    }),
  );

const word = (digits: string) => `0x${digits.padStart(64, "0")}` as Hex.Hex;

/** A contract that clears 60 slots. It needs much more gas than it uses: a fifth is given back. */
const clearing = Effect.gen(function* () {
  const address = `0x${"4f".repeat(20)}` as Address.Address;
  const slots = Array.from({ length: 60 }, (_, index) => (index + 1).toString(16).padStart(2, "0"));
  yield* Anvil.setCode(address, `0x${slots.map((slot) => `600060${slot}55`).join("")}00`);
  for (const slot of slots) {
    yield* Anvil.setStorageAt(address, word(slot), word("1"));
  }
  return address;
});

/** Reverts as long as its first slot is empty: a vault that is not open yet. */
const closed = Effect.gen(function* () {
  const address = `0x${"4e".repeat(20)}` as Address.Address;
  yield* Anvil.setCode(address, "0x60005415600857005b60006000fd");
  return address;
});

anvil("What an owner of a Safe approves", (it) => {
  it.effect("is no refund that nobody spoke of", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const prepared = yield* Safe.prepare(safe, [pay(1n)]);
      const paying = yield* having(prepared, {
        gasPrice: 1n,
        baseGas: 10n ** 15n,
        refundReceiver: dan.address,
      });
      const owner = counted(alice);
      const refused = yield* Effect.flip(Safe.sign(paying).pipe(Effect.provide(owner.layer)));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Refund" } });
      expect(refused.message).toContain("REFUND: the Safe also pays 0x90F79bf6");
      expect(owner.asked).toEqual([]);
      const signed = yield* Safe.sign(paying, { refund: true }).pipe(Effect.provide(owner.layer));
      expect(owner.asked).toHaveLength(1);

      // sending it approves it too, for an owner who says so: of the refund as well
      const unsaid = yield* Effect.flip(Safe.execute(signed, { approve: true }).pipe(as(bob)));
      expect(unsaid).toMatchObject({ reason: { _tag: "Refund" } });
      expect((yield* Safe.info(safe)).nonce).toBe(0);
      // what the owners signed is executed by anybody, with no word
      const both = yield* Safe.sign(signed, { refund: true }).pipe(as(carol));
      // an estimate is made with no gas price, and counts no refund in ether
      const gas = Tx.fields({ gas: 1_000_000n });
      yield* waited(Safe.execute(both)).pipe(gas, as(Safes.stranger));
      expect((yield* Safe.info(safe)).nonce).toBe(1);

      const next = yield* having(yield* Safe.prepare(safe, [pay(1n)]), { gasPrice: 1n });
      const one = yield* Safe.sign(next, { refund: true }).pipe(as(alice));
      yield* waited(Safe.execute(one, { approve: true, refund: true })).pipe(gas, as(bob));
      expect((yield* Safe.info(safe)).nonce).toBe(2);
    }).pipe(quickly),
  );

  it.effect("is not what they send, unless they say so", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(5n)])).pipe(as(alice));
      const unseenBy = yield* Effect.flip(Safe.execute(signed).pipe(as(bob)));
      expect(unseenBy).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotEnough" } });
      expect(unseenBy.message).toContain("has 1 of the 2 signatures it needs");
      expect(unseenBy.message).toContain("`approve: true`");
      // who is no owner is told who is missing, and nothing of an approval
      const stranger = Safe.execute(signed, { approve: true }).pipe(as(Safes.stranger));
      const missing = yield* Effect.flip(stranger);
      expect(missing).toMatchObject({ reason: { _tag: "NotEnough" } });
      expect(missing.message).toContain(carol.address);
      expect(missing.message).not.toContain("approve");
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(0n);
      yield* waited(Safe.execute(signed, { approve: true })).pipe(as(bob));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(5n);
    }).pipe(quickly),
  );

  it.effect("is not asked of them once the nonce is used", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const dead = yield* Safe.sign(yield* Safe.prepare(safe, [pay(5n)])).pipe(as(alice));
      const other = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])).pipe(as(alice));
      yield* waited(Safe.execute(other, { approve: true })).pipe(as(bob));
      const owner = counted(bob);
      const refused = yield* Effect.flip(Safe.sign(dead).pipe(Effect.provide(owner.layer)));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Nonce" } });
      expect(refused.message).toContain("The nonce 0 of");
      expect(owner.asked).toEqual([]);
      // who signed it before is asked nothing, and has what they had
      expect(yield* Safe.sign(dead).pipe(as(alice))).toEqual(dead);
    }).pipe(quickly),
  );

  it.effect("counts no more when its owner is removed", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const late = yield* Safe.prepare(safe, [pay(5n)], { nonce: 1 });
      const both = yield* Effect.flatMap(Safe.sign(late).pipe(as(alice)), (one) =>
        Safe.sign(one).pipe(as(bob)),
      );
      yield* Safe.propose(both);
      expect((yield* Safe.status(both))._tag).toBe("Confirmed");
      const before = yield* Safe.previous(ABC, bob.address);
      const removes = yield* Safe.prepare(safe, [
        Safe.Contract(safe).removeOwner(before, bob.address, 2n),
      ]);
      const signed = yield* Safe.sign(removes).pipe(as(alice));
      yield* waited(Safe.execute(signed, { approve: true })).pipe(as(carol));
      expect(yield* Safe.status(both)).toMatchObject({
        _tag: "Confirming",
        confirmedBy: [alice.address],
        notYet: [carol.address],
      });
      const [found] = yield* Safe.waiting(safe);
      expect(found!.confirmations.map(({ owner }) => owner)).toEqual([alice.address]);
      const early = yield* Effect.flip(Safe.execute(both).pipe(as(Safes.stranger)));
      expect(early).toMatchObject({ reason: { _tag: "NotEnough" } });
      expect(early.message).toContain(carol.address);
      expect(early.message).not.toContain(bob.address);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("is not spent on calls that fail inside: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const probe = Probe(yield* deploy(ProbeCode));
      // with one of these a Safe uses the nonce, and its transaction succeeds, when its calls fail
      const limits = [{ safeTxGas: 60_000n }, { safeTxGas: 60_000n, gasPrice: 1n }];
      for (const limit of limits) {
        const failing = yield* having(yield* Safe.prepare(safe, [pay(1n), probe.fail()]), limit);
        const signed = yield* Safe.sign(failing, { refund: true }).pipe(as(alice));
        const node = Counting.make();
        const executing = Safe.execute(signed).pipe(node.provide, as(Safes.stranger));
        const refused = yield* Effect.flip(executing);
        expect(refused).toMatchObject({ _tag: "TxReverted", call: 1, receipts: [] });
        expect(node.count("eth_sendRawTransaction")).toBe(0);
        expect((yield* Safe.info(safe)).nonce).toBe(0);
      }
    }).pipe(quickly),
  );

  it.effect.each(
    Safes.versions.flatMap((version) =>
      [0n, 1n, 100_000n].map((safeTxGas) => ({ version, safeTxGas })),
    ),
  )("runs with the gas its calls need, and not what they use: %o", ({ version, safeTxGas }) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const to = yield* clearing;
      const asked = yield* having(yield* Safe.prepare(safe, [{ to, value: 5n }]), { safeTxGas });
      const signed = yield* Safe.sign(asked).pipe(as(alice));
      yield* waited(Safe.execute(signed)).pipe(as(Safes.stranger));
      expect(yield* Safe.status(signed)).toMatchObject({ _tag: "Executed" });
      expect(yield* Eth.getBalance(to, "latest")).toBe(5n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not sent with a gas limit that is too low for its calls", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const to = yield* clearing;
      const asked = yield* having(yield* Safe.prepare(safe, [{ to, value: 5n }]), {
        safeTxGas: 1n,
      });
      const signed = yield* Safe.sign(asked).pipe(as(alice));
      const node = Counting.make();
      const refused = yield* Safe.execute(signed).pipe(
        Tx.fields({ gas: 250_000n }),
        node.provide,
        as(Safes.stranger),
        Effect.flip,
      );
      expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Gas" } });
      expect(refused.message).toContain("a gas limit of 250000");
      expect(node.count("eth_sendRawTransaction")).toBe(0);
      // one that is enough is used as it is
      const sent = yield* Safe.execute(signed).pipe(
        Tx.fields({ gas: 700_000n }),
        Effect.tap((sent) => Tx.wait(sent)),
        as(Safes.stranger),
      );
      const [hash] = sent._tag === "Transactions" ? sent.hashes : [];
      expect((yield* Eth.getTransactionByHash(hash!))?.gas).toBe(700_000n);
      expect(yield* Eth.getBalance(to, "latest")).toBe(5n);
    }).pipe(quickly),
  );

  it.effect("is not sent when its calls need more gas than a transaction may have", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      // it reverts with less than 20,000,000, which a block has and a transaction has not
      const to = `0x${"4d".repeat(20)}` as Address.Address;
      yield* Anvil.setCode(to, "0x6301312d005a11600d575f5ffd5b00");
      const asked = yield* having(yield* Safe.prepare(safe, [{ to }]), { safeTxGas: 1n });
      const signed = yield* Safe.sign(asked).pipe(as(alice));
      const node = Counting.make();
      const executing = Safe.execute(signed).pipe(node.provide, as(Safes.stranger));
      const refused = yield* Effect.flip(executing);
      expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Gas" } });
      expect(refused.message).toContain("the most that one transaction may ask for");
      expect(node.count("eth_sendRawTransaction")).toBe(0);
      expect((yield* Safe.info(safe)).nonce).toBe(0);
    }).pipe(quickly),
  );

  it.effect("is not said to fail by a node that does not answer, and nothing is sent", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const asked = yield* having(yield* Safe.prepare(safe, [pay(0n)]), { safeTxGas: 1n });
      const signed = yield* Safe.sign(asked).pipe(as(alice));
      for (const method of ["eth_estimateGas", "eth_call"]) {
        const node = Counting.make();
        const refused = yield* Safe.execute(signed).pipe(
          node.provide,
          // the first questions, about the Safe itself, are answered
          away(method, method === "eth_call" ? { of: "0x6a761202" } : {}),
          as(Safes.stranger),
          Effect.flip,
        );
        expect(refused, method).toMatchObject({ _tag: "RpcError", code: -32000 });
        expect(node.count("eth_sendRawTransaction")).toBe(0);
      }
    }).pipe(quickly),
  );

  it.effect("is not sent by a contract, whose gas nobody can set, when its calls need more", () =>
    Effect.gen(function* () {
      const { safe: parent } = yield* Safes.make({ owners: [alice.address] });
      const { safe } = yield* Safes.make({ owners: ABC, salt: 1n });
      const to = yield* clearing;
      const asked = yield* having(yield* Safe.prepare(safe, [{ to, value: 5n }]), {
        safeTxGas: 1n,
      });
      const signed = yield* Safe.sign(asked).pipe(as(alice));
      const executing = Safe.execute(signed).pipe(Effect.provide(safeOf(parent, alice)));
      const refused = yield* Effect.flip(executing);
      expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Gas" } });
      expect(refused.message).toContain("from the account of a key");
      expect((yield* Safe.info(safe)).nonce).toBe(0);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is proposed by a Safe of several owners, that runs it another day", () =>
    Effect.gen(function* () {
      const { safe: parent } = yield* Safes.make({
        owners: [alice.address, bob.address],
        threshold: 2,
      });
      const { safe } = yield* Safes.make({ owners: ABC, salt: 1n });
      const to = yield* closed;
      const asked = yield* having(yield* Safe.prepare(safe, [{ to }]), { safeTxGas: 60_000n });
      const signed = yield* Safe.sign(asked).pipe(as(carol));
      // whoever sends it now is told that it fails now
      const now = yield* Effect.flip(Safe.execute(signed).pipe(as(Safes.stranger)));
      expect(now).toMatchObject({ _tag: "TxReverted", receipts: [] });
      const proposed = yield* Safe.execute(signed).pipe(Effect.provide(safeOf(parent, alice)));
      expect(yield* Safe.status(proposed)).toMatchObject({
        _tag: "Confirming",
        notYet: [bob.address],
      });
      // and the refusal was of that day
      yield* Anvil.setStorageAt(to, word("0"), word("1"));
      yield* waited(Safe.execute(signed)).pipe(as(Safes.stranger));
      expect(yield* Safe.status(signed)).toMatchObject({ _tag: "Executed" });
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is what was checked, whatever is done to it meanwhile", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const given = yield* Safe.prepare(safe, [pay(1n)]);
      const { safeTxHash } = given;
      const fields = given.fields as { -readonly [K in keyof Safe.Fields]: Safe.Fields[K] };
      const Changing = Layer.effect(Signer.Signer)(
        Signer.Signer.useSync((signer) => ({
          ...signer,
          accounts: Effect.tap(signer.accounts, () =>
            Effect.sync(() => {
              fields.to = dan.address;
              fields.value = 10n ** 18n;
            }),
          ),
        })),
      ).pipe(Layer.provide(signerOf(alice)));
      const signed = yield* Safe.sign(given).pipe(Effect.provide(Changing));
      expect(given.fields.to).toBe(dan.address);
      expect(signed).toMatchObject({ safeTxHash, fields: { to: nobody, value: 1n } });
      yield* waited(Safe.execute(signed)).pipe(as(Safes.stranger));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(1n);
    }).pipe(quickly),
  );

  it.effect("is asked of them, when a signature that is not theirs is there under their name", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const prepared = yield* Safe.prepare(safe, [pay(1n)]);
      const { signature } = (yield* unseen(dan, prepared)).confirmations[0]!;
      const fakes: ReadonlyArray<Safe.Confirmation> = [
        { owner: alice.address, signature: "0x01", contract: true },
        { owner: alice.address, signature },
      ];
      for (const fake of fakes) {
        const owner = counted(alice);
        const signing = Safe.sign({ ...prepared, confirmations: [fake] });
        const signed = yield* signing.pipe(Effect.provide(owner.layer));
        expect(owner.asked).toHaveLength(1);
        expect(signed.confirmations).toHaveLength(1);
        expect(signed.confirmations[0]).not.toEqual(fake);
      }
      // a queue that was given the false one first counts the true one
      const queue = yield* SafeQueue.SafeQueue;
      yield* queue.put({ ...prepared, confirmations: [fakes[0]!] });
      const [found] = yield* Safe.waiting(safe);
      expect(found!.confirmations).toEqual([]);
      const handle = yield* Safe.propose(yield* Safe.sign(found!).pipe(as(alice)));
      expect(yield* Safe.status(handle)).toMatchObject({
        _tag: "Confirmed",
        confirmedBy: [alice.address],
      });
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("runs, and is not sent to a MultiSend the chain does not have", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const prepared = yield* Safe.prepare(safe, [pay(1n), pay(2n)]);
      const nowhere = yield* having(prepared, { to: multiSendCallOnly["1.5.0"][0]! });
      const owner = counted(alice);
      const signing = Safe.sign(nowhere).pipe(Effect.provide(owner.layer));
      expect(yield* Effect.flip(signing)).toMatchObject({ reason: { _tag: "NoMultiSend" } });
      expect(owner.asked).toEqual([]);
      const executing = Safe.execute(yield* unseen(alice, nowhere)).pipe(as(Safes.stranger));
      expect(yield* Effect.flip(executing)).toMatchObject({ reason: { _tag: "NoMultiSend" } });
      // published since: it is looked for again
      yield* Safes.published("1.5.0");
      yield* waited(Safe.execute(yield* Safe.sign(nowhere).pipe(as(alice)))).pipe(as(alice));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(3n);
    }).pipe(quickly),
  );

  it.effect.each(Safes.versions)("runs with the MultiSend of the Safe: %s", (version) =>
    Effect.gen(function* () {
      for (const other of Safes.versions) yield* Safes.published(other);
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const { fields } = yield* Safe.prepare(safe, [pay(1n), pay(2n)]);
      expect(multiSendCallOnly[version]).toContain(fields.to);
    }),
  );

  it.effect("is signed by a key that delegates its account (EIP-7702)", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version: "1.4.1", owners: ABC });
      const code = `0xef0100${"63".repeat(20)}` as Hex.Hex;
      yield* Anvil.setCode(alice.address, code);
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])).pipe(as(alice));
      expect(signed.confirmations[0]).not.toHaveProperty("contract");
      yield* waited(Safe.execute(signed)).pipe(as(Safes.stranger));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(1n);
    }).pipe(quickly),
  );

  it.effect("is of two contracts at once, from 1.5.0", () =>
    Effect.gen(function* () {
      const accounts = [
        yield* deploy(SmartAccountCode, carol.address),
        yield* deploy(SmartAccountCode, dan.address),
      ] as const;
      const { safe } = yield* Safes.make({
        version: "1.5.0",
        owners: [...accounts, alice.address],
        threshold: 3,
      });
      const prepared = yield* Safe.prepare(safe, [pay(1n)]);
      const signed = yield* Safe.sign(prepared).pipe(
        Effect.provide(contractOf(accounts[0], carol)),
        Effect.flatMap((one) => Safe.sign(one).pipe(Effect.provide(contractOf(accounts[1], dan)))),
        Effect.flatMap((two) => Safe.sign(two).pipe(as(alice))),
      );
      yield* waited(Safe.execute(signed)).pipe(as(Safes.stranger));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(1n);
    }).pipe(quickly),
  );

  it.effect("is not asked for a Safe older than 1.3.0", () =>
    Effect.gen(function* () {
      const { safe, contracts } = yield* Safes.make({ version: "1.3.0", owners: ABC });
      const digits = (text: string) => Buffer.from(text).toString("hex");
      const code = yield* Eth.getCode(contracts.singletonL2, "latest");
      const single = yield* Eth.getCode(contracts.singleton, "latest");
      const older = (of: string) => of.replaceAll(digits("1.3.0"), digits("1.2.0")) as Hex.Hex;
      expect(older(single)).not.toBe(single);
      yield* Anvil.setCode(contracts.singletonL2, older(code));
      yield* Anvil.setCode(contracts.singleton, older(single));
      const refused = yield* Effect.flip(Safe.info(safe));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "NotASafe" } });
      expect(refused.message).toContain("its version is 1.2.0");
    }),
  );
});

anvil("The place of the next transaction of a Safe", (it) => {
  /** A queue that holds these: what each one's nonce is, and who signed it. */
  const holding = Effect.fnUntraced(function* (
    safe: Address.Address,
    all: ReadonlyArray<readonly [nonce: number, signed: boolean]>,
  ) {
    const queue = yield* SafeQueue.SafeQueue;
    for (const [nonce, isSigned] of all) {
      const prepared = yield* Safe.prepare(safe, [pay(1n)], { nonce });
      yield* queue.put(isSigned ? yield* Safe.sign(prepared).pipe(as(alice)) : prepared);
    }
    const next = yield* Safe.nextNonce(safe);
    const waiting = (yield* Safe.waiting(safe)).map(({ fields }) => fields.nonce);
    return { next, waiting };
  });

  it.effect.each([
    ["none waits", [], 0],
    [
      "after the last that an owner signed, and not after how many there are",
      [
        [5, true],
        [0, true],
      ],
      6,
    ],
    ["one at a far nonce that nobody signed holds nothing", [[4_000_000, false]], 0],
    [
      "after one that a delegate proposed there",
      [
        [0, false],
        [1, false],
        [7, false],
      ],
      2,
    ],
    [
      "after both",
      [
        [3, true],
        [4, false],
        [9, false],
      ],
      5,
    ],
  ] as ReadonlyArray<readonly [string, ReadonlyArray<readonly [number, boolean]>, number]>)(
    "%s",
    ([, all, expected]) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC });
        const { next, waiting } = yield* holding(safe, all);
        expect(next).toBe(expected);
        expect(waiting).toEqual(all.map(([nonce]) => nonce).toSorted((a, b) => a - b));
      }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not known when two are sent before a block, and not said", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* Effect.gen(function* () {
        yield* Anvil.setAutomine(false);
        const sent = [yield* Tx.submit([pay(1n)]), yield* Tx.submit([pay(2n)])];
        yield* Anvil.mine();
        for (const pending of sent) {
          expect(Option.getOrThrow(Safe.submitted(pending))).not.toHaveProperty("nonce");
          yield* Tx.wait(pending);
        }
      }).pipe(Effect.provide(safeOf(safe, alice)));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(3n);
      expect((yield* Safe.info(safe)).nonce).toBe(2);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );
});
