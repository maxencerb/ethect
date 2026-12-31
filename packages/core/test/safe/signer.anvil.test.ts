import { assert, describe, expect } from "@effect/vitest";
import { Clock, Data, Deferred, Duration, Effect, Fiber, Layer, Option, Result } from "effect";
import { KeyValueStore } from "effect/persistence";
import {
  Abi,
  type Address,
  Blob,
  Delegation,
  Hash,
  type Hex,
  Signature,
  Signer,
  Transport,
  Tx,
  TypedData,
} from "../../src/index.ts";
import * as Message from "../../src/crypto/Message.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { mined } from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { cut } from "../harness/cut.ts";
import { deploy } from "../harness/deploy.ts";
import * as Safes from "../harness/safes.ts";
import { aheadOfTime, ANVIL, onceReplaced, quickly } from "../tx/kit.ts";
import {
  alice,
  as,
  bob,
  carol,
  contractOf,
  counted,
  dan,
  Failed,
  nobody,
  Probe,
  safeOf,
  signerOf,
} from "./owners.ts";

const ABC = [alice, bob, carol].map(({ address }) => address);

const said = (pending: Tx.Pending) => Option.getOrThrow(Safe.submitted(pending));

/** A wait that looks at each block for more than two minutes, by a clock that is moved. */
const afterTwoMinutes = <A, E, R>(wait: Effect.Effect<A, E, R>) => {
  const clock = aheadOfTime();
  return Effect.gen(function* () {
    const waiting = yield* Effect.forkChild(wait.pipe(clock.provide));
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(Effect.sleep("30 millis"), Effect.andThen(clock.skip(20_000), Anvil.mine())),
      ),
    );
    return yield* Fiber.join(waiting);
  }).pipe(Effect.scoped);
};

/** A clock whose pauses are a fiftieth of what they are. */
const sooner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Clock.clockWith((clock) =>
    Effect.provideService(
      effect,
      Clock.Clock,
      Object.create(clock, {
        sleep: { value: (pause: Duration.Duration) => clock.sleep(Duration.times(pause, 0.02)) },
      }) as Clock.Clock,
    ),
  );

const pay = (value: bigint) => ({ to: nobody, value });

// `digestOf`, of the page of `Safe.messageTypedData`
const bytes = (text: string) => new TextEncoder().encode(text);
const digestOf = (message: string) => {
  const text = bytes(message);
  return Hash.keccak256(
    new Uint8Array([...bytes(`\x19Ethereum Signed Message:\n${text.length}`), ...text]),
  );
};

anvil("Safe.signer", (it) => {
  it.effect.each(Safes.versions)("executes at once when one signature is enough: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const probe = Probe(yield* deploy(ProbeCode));
      const owner = counted(alice);
      yield* Effect.gen(function* () {
        expect(yield* Signer.address).toBe(safe);
        const pending = yield* Tx.submit([probe.set(1n), pay(2n), probe.set(3n)]);
        expect(pending).toMatchObject({ _tag: "Handle", kind: "safe", from: safe, chainId: ANVIL });
        // one hash for three calls, known before the block
        const { execution, nonce } = said(pending);
        // another one may get in before it: its nonce is not known yet
        expect(nonce).toBeUndefined();
        expect(execution).toMatchObject({ _tag: "Transactions", from: alice.address });
        const receipts = yield* Tx.wait(pending);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({
          transactionHash: (execution as Tx.Transactions).hashes[0],
          from: alice.address,
          to: safe,
        });
        expect(yield* Safe.status(pending)).toMatchObject({
          _tag: "Executed",
          required: 1,
          confirmedBy: [alice.address],
        });
      }).pipe(Effect.provide(Safe.signer(safe).pipe(Layer.provide(owner.layer))));
      expect(yield* probe.value()).toBe(3n);
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(2n);
      // sending it was the approval
      expect(owner.asked).toEqual([]);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("reads the receipt and its block for the wait, which asks for neither again", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit({ to: nobody, value: 1n });
        yield* mined((said(pending).execution as Tx.Transactions).hashes[0]!);
        const before = counting.requests.length;
        yield* Tx.wait(pending);
        const asked = counting.requests.slice(before).map(({ method }) => method);
        expect(asked).toEqual(["eth_getTransactionReceipt", "eth_getBlockByNumber"]);
      }).pipe(Effect.provide(safeOf(safe, alice)), counting.provide);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  /** The failure of a second copy of the package, as an app and a library may each have one. */
  const OtherLost = class extends Data.TaggedError("TxLost")<any> {} as unknown as typeof Tx.Lost;
  for (const [which, Lost] of [
    ["", Tx.Lost],
    [", in a second copy of the package", OtherLost],
  ] as const) {
    it.effect(
      `is found by its own hash when who pays does not say whether it sent it${which}`,
      () =>
        Effect.gen(function* () {
          const { safe } = yield* Safes.make({ owners: ABC });
          // a wallet that sends, and whose answer is lost
          const silent = Layer.effect(
            Signer.Sender,
            Effect.map(Signer.Sender, (sender) => ({
              ...sender,
              submit: (request) =>
                Effect.andThen(
                  sender.submit(request),
                  Effect.fail(new Lost({ reason: { _tag: "Unanswered" }, receipts: [] })),
                ),
            })),
          ).pipe(Layer.provideMerge(counted(alice).layer));
          yield* Effect.gen(function* () {
            const lost = yield* Effect.flip(Tx.submit([pay(3n)]));
            const { pending } = lost as Tx.Lost;
            expect(lost).toMatchObject({ _tag: "TxLost", reason: { _tag: "Unanswered" } });
            expect(pending).toMatchObject({ kind: "safe", from: safe });
            const [receipt] = yield* Tx.wait(pending!);
            expect(receipt!.to).toBe(safe);
          }).pipe(Effect.provide(Safe.signer(safe).pipe(Layer.provide(silent))));
          expect(yield* Eth.getBalance(nobody, "latest")).toBe(3n);
        }).pipe(quickly, Effect.provide(SafeQueue.memory)),
    );
  }

  describe("asked of an owner's wallet that does not answer", () => {
    /** Alice's wallet: its prompt stays open, and she says yes to it later. */
    const late = () => {
      const open: Array<Effect.Effect<unknown, unknown, Transport.Transport>> = [];
      const layer = Layer.effect(
        Signer.Sender,
        Effect.map(Signer.Sender, (sender) => ({
          ...sender,
          submit: (request) => {
            open.push(sender.submit(request));
            return Effect.fail(new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [] }));
          },
        })),
      ).pipe(Layer.provideMerge(signerOf(alice)));
      return { layer, approve: Effect.suspend(() => open.shift()!) };
    };
    const lostOf = <A, E extends { readonly _tag: string }, R>(sending: Effect.Effect<A, E, R>) =>
      Effect.map(Effect.flip(sending), (error) => {
        assert(error instanceof Tx.Lost, `${error._tag}`);
        return error;
      });
    const paid = Eth.getBalance(nobody, "latest");

    it.effect("is not dropped when another one takes its nonce: it runs at the next", () =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC });
        const wallet = late();
        const once = Tx.sendOnce(pay(5n), { key: "invoice-7" }).pipe(
          Effect.provide(Safe.signer(safe).pipe(Layer.provide(wallet.layer))),
          Effect.provide(Tx.Once.stored),
        );
        const { pending } = yield* lostOf(once);
        expect(said(pending!)).toMatchObject({ safe });
        expect(said(pending!)).not.toHaveProperty("nonce");

        // bob pays something else with the same Safe, for good
        yield* Tx.send({ to: dan.address, value: 1n }).pipe(Effect.provide(safeOf(safe, bob)));
        yield* Anvil.mine(12);
        const { cause } = yield* lostOf(afterTwoMinutes(once));
        expect(cause?.message).toContain(`${alice.address} was asked to execute`);
        expect(cause?.message).toContain("before you pay again");
        yield* wallet.approve;
        yield* Anvil.mine();
        expect(yield* paid).toBe(5n);
      }).pipe(quickly, Effect.provide(Layer.merge(SafeQueue.memory, KeyValueStore.layerMemory))),
    );

    it.effect("is never said to be sent again with no risk: the approval has no nonce", () =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC });
        const wallet = late();
        const Mine = Safe.signer(safe).pipe(Layer.provide(wallet.layer));
        const { pending } = yield* lostOf(Tx.submit(pay(5n)).pipe(Effect.provide(Mine)));
        const { cause } = yield* lostOf(
          afterTwoMinutes(Tx.wait(pending!)).pipe(Effect.provide(Mine)),
        );
        expect(cause?.message).not.toContain("Tx.fields");
        expect(yield* Safe.status(pending!)).toMatchObject({ _tag: "Confirmed" });
      }).pipe(quickly, Effect.provide(SafeQueue.memory)),
    );

    it.effect("is found when the owner had signed it: the handle says who, and the nonce", () =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC });
        const wallet = late();
        const Mine = Safe.signer(safe).pipe(Layer.provide(wallet.layer));
        const signed = Tx.submit(pay(5n), { fields: { nonce: 0 } }).pipe(Effect.provide(Mine));
        const { pending } = yield* lostOf(signed);
        expect(said(pending!)).toMatchObject({ nonce: 0, signedBy: alice.address });
        const { cause } = yield* lostOf(
          afterTwoMinutes(Tx.wait(pending!)).pipe(Effect.provide(Mine)),
        );
        expect(cause?.message).toContain("Tx.fields({ nonce: 0 })");

        // as the message says: two are out, and one runs
        yield* lostOf(signed);
        yield* wallet.approve;
        const [receipt] = yield* Tx.wait(pending!).pipe(Effect.provide(Mine));
        expect(receipt!.to).toBe(safe);
        yield* Effect.flip(wallet.approve);
        expect(yield* paid).toBe(5n);
      }).pipe(quickly, Effect.provide(SafeQueue.memory)),
    );
  });

  it.effect("is one transaction of the Safe with Tx.send too", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const probe = Probe(yield* deploy(ProbeCode));
      const [receipt] = yield* Tx.send([probe.set(1n), probe.set(2n)]).pipe(
        Effect.provide(safeOf(safe, alice)),
      );
      expect(receipt!.from).toBe(alice.address);
      expect(yield* probe.value()).toBe(2n);
      expect((yield* Safe.info(safe)).nonce).toBe(1);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("leaves it to the other owners otherwise: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC, threshold: 2 });
      const probe = Probe(yield* deploy(ProbeCode));
      const pending = yield* Tx.submit([probe.set(4n)]).pipe(Effect.provide(safeOf(safe, alice)));
      expect(said(pending)).toMatchObject({ nonce: 0, safe });
      expect(said(pending).execution).toBeUndefined();
      expect(yield* Safe.status(pending)).toMatchObject({
        _tag: "Confirming",
        confirmedBy: [alice.address],
        notYet: [bob.address, carol.address],
      });
      const waiting = yield* Effect.forkChild(
        Tx.wait(pending).pipe(Effect.provide(safeOf(safe, alice))),
      );

      // the other owner, in another program that has the same queue
      const [found] = yield* Safe.waiting(safe);
      expect(found!.safeTxHash).toBe(said(pending).safeTxHash);
      expect(Safe.describe(found!, [probe])).toMatchObject([{ name: "set", args: [4n] }]);
      const signed = yield* Safe.sign(found!).pipe(as(bob));
      yield* Safe.propose(signed);
      expect(yield* Safe.status(pending)).toMatchObject({
        _tag: "Confirmed",
        confirmedBy: [alice.address, bob.address],
      });
      const executed = yield* Safe.execute(signed).pipe(as(bob));

      const [receipt] = yield* Fiber.join(waiting);
      expect(receipt!.transactionHash).toBe((executed as Tx.Transactions).hashes[0]);
      expect(yield* probe.value()).toBe(4n);
      expect(yield* Safe.waiting(safe)).toEqual([]);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("puts each one after the last that waits, two at once too", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      expect(yield* Safe.nextNonce(safe)).toBe(0);
      const given = yield* Effect.all([Tx.submit([pay(1n)]), Tx.submit([pay(2n)])], {
        concurrency: "unbounded",
      }).pipe(Effect.provide(safeOf(safe, alice)));
      expect(new Set(given.map((pending) => said(pending).nonce))).toEqual(new Set([0, 1]));
      expect(yield* Safe.nextNonce(safe)).toBe(2);
      expect((yield* Safe.waiting(safe)).map(({ fields }) => fields.nonce)).toEqual([0, 1]);
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("waits for no other whose server stopped it as its owner signed", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const signature = Deferred.makeUnsafe<void>();
      let signs = 0;
      const Owner = Signer.fromSign({
        address: alice.address,
        sign: (digest) =>
          Effect.andThen(
            ++signs === 1 ? Deferred.await(signature) : Effect.void,
            Effect.promise(() => alice.viem.sign({ hash: digest })),
          ),
      });
      yield* Effect.gen(function* () {
        yield* cut(Tx.submit([pay(1n)]));
        while (signs === 0) yield* Effect.sleep("10 millis");
        const next = yield* sooner(Tx.submit([pay(2n)]));
        expect(said(next).nonce).toBe(0);
        // it is signed after all: nothing is proposed beside the other one
        yield* Deferred.succeed(signature, undefined);
        yield* Eth.blockNumber();
        expect(yield* Safe.waiting(safe)).toHaveLength(1);
      }).pipe(Effect.provide(Safe.signer(safe).pipe(Layer.provide(Owner))));
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("takes the place of one that waits when it is given its nonce", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      /** Signs one that waits as bob too, and executes it: the transaction that did. */
      const run = Effect.fnUntraced(function* (pending: Tx.Pending) {
        const found = (yield* Safe.waiting(safe)).find(
          ({ safeTxHash }) => safeTxHash === said(pending).safeTxHash,
        );
        const sent = yield* Safe.execute(yield* Safe.sign(found!));
        const [receipt] = yield* Tx.wait(sent);
        return receipt!.transactionHash;
      }, as(bob));
      yield* Effect.gen(function* () {
        // others that are executed: one before it is made, and one at the nonce before its own
        yield* run(yield* Tx.submit([pay(10n)]));
        const before = yield* Tx.submit([pay(10n)]);
        const first = yield* Tx.submit([pay(1n)]);
        const { nonce } = said(first);
        const instead = yield* Tx.submit([pay(2n)]).pipe(Tx.fields({ nonce }));
        expect([before, first, instead].map((one) => said(one).nonce)).toEqual([1, 2, 2]);
        yield* run(before);
        const replacedBy = yield* run(instead);
        yield* Tx.wait(instead);
        yield* Anvil.mine(10);
        expect(yield* Safe.status(first)).toMatchObject({ _tag: "Replaced" });
        const ended = yield* onceReplaced(Effect.flip(Tx.wait(first)));
        expect(ended).toMatchObject({ _tag: "TxDropped", replacedBy });
      }).pipe(Effect.provide(safeOf(safe, alice)));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(22n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("signs first when the nonce was given: that very one, or none", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const owner = counted(alice);
      const pending = yield* Tx.submit([pay(1n)]).pipe(
        Tx.fields({ nonce: 0 }),
        Effect.provide(Safe.signer(safe).pipe(Layer.provide(owner.layer))),
      );
      expect(owner.asked).toHaveLength(1);
      expect(said(pending).execution).toBeDefined();
      // a later one waits for those before it, also when one owner is enough
      const later = yield* Tx.submit([pay(1n)]).pipe(
        Tx.fields({ nonce: 5 }),
        Effect.provide(safeOf(safe, alice)),
      );
      expect(said(later).execution).toBeUndefined();
      expect(yield* Safe.status(later)).toMatchObject({ _tag: "Confirmed", nonce: 5 });
      yield* Tx.wait(pending).pipe(Effect.provide(safeOf(safe, alice)));
      const used = yield* Effect.flip(
        Tx.submit([pay(1n)]).pipe(Tx.fields({ nonce: 0 }), Effect.provide(safeOf(safe, alice))),
      );
      expect(used).toMatchObject({ _tag: "SignerError", reason: { _tag: "Unknown" } });
      expect((used as Error).message).toContain("The nonce 0 of");
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("signs with an owner, and another account pays", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const pays = Layer.effect(Signer.Sender)(Signer.Sender).pipe(
        Layer.provide(signerOf(Safes.stranger)),
      );
      const owner = contractOf(bob.address, bob);
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay(1n)]);
        expect(said(pending)).toMatchObject({
          signedBy: bob.address,
          execution: { from: Safes.stranger.address },
        });
        const [receipt] = yield* Tx.wait(pending);
        expect(receipt!.from).toBe(Safes.stranger.address);
        expect(yield* Safe.status(pending)).toMatchObject({ confirmedBy: [bob.address] });
      }).pipe(Effect.provide(Safe.signer(safe).pipe(Layer.provide(Layer.merge(owner, pays)))));
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("only proposes, for an owner that sends nothing", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const pending = yield* Tx.submit([pay(1n)]).pipe(
        Effect.provide(Safe.proposer(safe).pipe(Layer.provide(contractOf(bob.address, bob)))),
      );
      expect(said(pending).execution).toBeUndefined();
      expect(yield* Safe.status(pending)).toMatchObject({ _tag: "Confirmed" });
      const [found] = yield* Safe.waiting(safe);
      yield* Effect.flatMap(Safe.execute(found!), (sent) => Tx.wait(sent)).pipe(as(Safes.stranger));
      expect(yield* Safe.status(pending)).toMatchObject({ _tag: "Executed" });
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("says that it waits, for an owner that cannot ask who was to send it", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])).pipe(as(alice));
      const { id, ...handle } = yield* Safe.propose(signed);
      const sent = { ...handle, id: `${id}.${alice.address}:eip5792:0x77` };
      const status = Signer.Sender.use((sender) => sender.status(sent));
      const proposer = Safe.proposer(safe).pipe(Layer.provide(contractOf(bob.address, bob)));
      expect(yield* status.pipe(Effect.provide(proposer))).toEqual({ _tag: "Pending" });
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("is never dropped by the Safe of another chain, at the same address", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const pending = yield* Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice)));
      // what a wallet reads once its user has it on a chain where this Safe did something else
      const paid = yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)])).pipe(as(alice));
      const both = yield* Safe.sign(paid).pipe(as(bob));
      yield* Effect.flatMap(Safe.execute(both), (sent) => Tx.wait(sent)).pipe(as(Safes.stranger));
      yield* Anvil.mine(20);
      const moved = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_chainId" ? Effect.succeed("0x1") : inner.request(method, params),
        }),
      );
      const status = Signer.Sender.use((sender) => sender.status(pending as Tx.Handle)).pipe(
        Effect.provide(safeOf(safe, alice)),
      );
      expect(yield* status).toMatchObject({ _tag: "Dropped" });
      expect(yield* Effect.flip(status.pipe(moved))).toMatchObject({
        _tag: "SignerError",
        reason: { _tag: "ChainMismatch" },
      });
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("signs no typed data that has no hash, and asks nobody", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const owner = counted(alice);
      const data = {
        domain: {},
        types: { Order: [{ name: "amount", type: "uint256" }] },
        primaryType: "Order",
        message: { amount: "a lot" },
      } as unknown as Signer.TypedData;
      const signing = Signer.signTypedData(data).pipe(
        Effect.provide(Safe.signer(safe).pipe(Layer.provide(owner.layer))),
      );
      expect(yield* Effect.flip(signing)).toMatchObject({
        _tag: "SignerError",
        reason: { _tag: "Unknown" },
      });
      expect(owner.asked).toEqual([]);
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("signs no typed data that is for another chain, and asks nobody", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      const owner = counted(alice);
      const Order = TypedData.make("Order", { amount: Abi.uint256 });
      const signing = (chainId: number) =>
        Signer.signTypedData(Order({ domain: { chainId }, message: { amount: 1n } })).pipe(
          Effect.provide(Safe.signer(safe).pipe(Layer.provide(owner.layer))),
        );
      const error = yield* Effect.flip(signing(8453));
      expect(error).toMatchObject({ _tag: "SignerError", reason: { _tag: "ChainMismatch" } });
      expect(error.message).toContain("for chain 8453");
      expect(owner.asked).toEqual([]);
      yield* signing(ANVIL);
      expect(owner.asked).toHaveLength(1);
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("creates no contract, and says it before anything of a list goes out", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const list = [pay(1n), { data: "0x6001" as const, value: 0n }];
      const refused = yield* Effect.flip(Tx.send(list).pipe(Effect.provide(safeOf(safe, alice))));
      expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Creation" } });
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(0n);
      expect((yield* Safe.info(safe)).nonce).toBe(0);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("acts as the owner it is told", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const refused = yield* Effect.flip(
        Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice, { owner: bob.address }))),
      );
      expect(refused).toMatchObject({ _tag: "SignerError", reason: { _tag: "Unauthorized" } });
      expect(
        yield* Effect.flip(Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, dan)))),
      ).toMatchObject({ _tag: "SignerError", reason: { _tag: "Unauthorized" } });
      const both = Signer.all([signerOf(alice), signerOf(bob)]);
      const [receipt] = yield* Tx.send([pay(1n)]).pipe(
        Effect.provide(Safe.signer(safe, { owner: bob.address }).pipe(Layer.provide(both))),
      );
      expect(receipt!.from).toBe(bob.address);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("fails with what a call reverts with, typed: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const probe = Probe(yield* deploy(ProbeCode));
      const reverted = yield* Effect.flip(
        Tx.submit([probe.set(8n), probe.fail()]).pipe(Effect.provide(safeOf(safe, alice))),
      );
      expect(reverted).toMatchObject({ _tag: "TxReverted", call: 1 });
      const { reason } = reverted as Tx.Reverted<Failed>;
      expect(reason).toBeInstanceOf(Failed);
      expect(reason).toMatchObject({ sender: safe, value: 8n });
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  /** What is sent now is in a block once the Safe has nothing left, and its calls revert there. */
  const revertedIn = Effect.fnUntraced(function* <A, E, R>(
    safe: Address.Address,
    submit: Effect.Effect<A, E, R>,
  ) {
    yield* Anvil.setAutomine(false);
    const pending = yield* submit;
    yield* Anvil.setBalance(safe, 0n);
    yield* Anvil.mine();
    yield* Anvil.setAutomine(true);
    return pending;
  });

  it.effect.each(Safes.versions)("is over when what it sent at once reverted: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      yield* Effect.gen(function* () {
        const first = yield* revertedIn(safe, Tx.submit([pay(5n)]));
        expect(yield* Effect.flip(Tx.wait(first))).toMatchObject({ _tag: "TxReverted" });
        const [hash] = (said(first).execution as Tx.Transactions).hashes;
        expect(yield* Safe.status(first)).toMatchObject({ _tag: "Failed", hash });
        // the transaction reverted: the node says why, and the signer gives the receipt it read
        const status = Signer.Sender.use((sender) => sender.status(first as Tx.Handle));
        const receipts = [yield* Eth.getTransactionReceipt(hash!)];
        expect(yield* status).toEqual({ _tag: "Reverted", hashes: [hash], receipts });
        expect((yield* Safe.info(safe)).nonce).toBe(0);

        // nobody can execute it: the approval of the owner was that transaction
        const { input } = (yield* Eth.getTransactionByHash(hash!))!;
        yield* Anvil.setBalance(safe, 10n);
        yield* Effect.flip(
          Eth.estimateGas({ from: Safes.stranger.address, to: safe, data: input! }),
        );

        // sent again, it takes the same nonce: the two are one transaction of the Safe, paid once
        const again = yield* Tx.submit([pay(5n)]);
        expect(said(again).safeTxHash).toBe(said(first).safeTxHash);
        const [receipt] = yield* Tx.wait(again);
        expect(yield* Safe.status(first)).toMatchObject({
          _tag: "Executed",
          hash: receipt!.transactionHash,
        });
      }).pipe(Effect.provide(safeOf(safe, alice)));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(5n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)(
    "is not over when what it sent at once reverted, and has the signature of an owner: %s",
    (version) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ version, owners: ABC });
        yield* Effect.gen(function* () {
          const pending = yield* revertedIn(
            safe,
            Tx.submit([pay(5n)]).pipe(Tx.fields({ nonce: 0 })),
          );
          expect(yield* Effect.flip(Tx.wait(pending))).toMatchObject({ _tag: "TxReverted" });
          expect(said(pending).signedBy).toBe(alice.address);
          expect(yield* Safe.status(pending)).toMatchObject({
            _tag: "Confirmed",
            confirmedBy: [alice.address],
          });

          // anyone sends the same bytes, once the Safe has what it takes
          const [hash] = (said(pending).execution as Tx.Transactions).hashes;
          const { input } = (yield* Eth.getTransactionByHash(hash!))!;
          yield* Anvil.setBalance(safe, 10n);
          const { transactionHash } = yield* Eth.sendTransactionSync({
            from: Safes.stranger.address,
            to: safe,
            data: input!,
          });
          expect(yield* Safe.status(pending)).toMatchObject({
            _tag: "Executed",
            hash: transactionHash,
          });
          // the same nonce again pays nobody twice
          const twice = Tx.submit([pay(5n)]).pipe(Tx.fields({ nonce: 0 }));
          expect((yield* Effect.flip(twice)).message).toContain("The nonce 0 of");
        }).pipe(Effect.provide(safeOf(safe, alice)));
        expect(yield* Eth.getBalance(nobody, "latest")).toBe(5n);
      }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is followed after a reload, by a program that has the queue no more", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const kept = yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay(1n)]);
        const [found] = yield* Safe.waiting(safe);
        const signed = yield* Safe.sign(found!).pipe(as(bob));
        yield* Effect.flatMap(Safe.execute(signed), (sent) => Tx.wait(sent)).pipe(as(bob));
        return Tx.toJson(pending);
      }).pipe(Effect.provide(safeOf(safe, alice)), Effect.provide(SafeQueue.memory));

      const pending = Option.getOrThrow(yield* Tx.fromJson(kept));
      expect(said(pending).nonce).toBe(0);
      yield* Effect.gen(function* () {
        const [receipt] = yield* Tx.wait(pending).pipe(Effect.provide(safeOf(safe, carol)));
        expect(receipt!.from).toBe(bob.address);
        expect(yield* Safe.status(pending)).toMatchObject({ _tag: "Executed" });
      }).pipe(Effect.provide(SafeQueue.memory));
    }).pipe(quickly),
  );

  it.effect("asks its owners to sign a message when one is enough", () =>
    Effect.gen(function* () {
      for (const version of Safes.versions) {
        const { safe } = yield* Safes.make({ version, owners: ABC });
        const signature = yield* Signer.signMessage("hello").pipe(
          Effect.provide(safeOf(safe, alice)),
        );
        expect(yield* Signature.verifyMessage({ address: safe, message: "hello", signature })).toBe(
          true,
        );
        expect(yield* Signature.verifyMessage({ address: safe, message: "other", signature })).toBe(
          false,
        );
        const data: Signer.TypedData = {
          domain: { name: "Test dapp", chainId: ANVIL },
          types: { Order: [{ name: "amount", type: "uint256" }] },
          primaryType: "Order",
          message: { amount: 5n },
        };
        const ofData = yield* Signer.signTypedData(data).pipe(Effect.provide(safeOf(safe, alice)));
        expect(yield* Signature.verifyTypedData({ address: safe, data, signature: ofData })).toBe(
          true,
        );
      }
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("has several owners sign a message by hand", () =>
    Effect.gen(function* () {
      for (const text of ["", "hello", "déjà vu"]) {
        expect(digestOf(text)).toBe(Result.getOrThrow(Message.digest(text)));
      }
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const refused = yield* Effect.flip(
        Signer.signMessage("hello").pipe(Effect.provide(safeOf(safe, alice))),
      );
      expect(refused).toMatchObject({ _tag: "SignerError", reason: { _tag: "Unauthorized" } });
      expect(refused.message).toContain("Safe.pack");

      const digest = digestOf("hello");
      const data = Safe.messageTypedData({ safe, chainId: ANVIL, digest });
      const signature = yield* Safe.pack([
        { owner: alice.address, signature: yield* Signer.signTypedData(data).pipe(as(alice)) },
        { owner: carol.address, signature: yield* Signer.signTypedData(data).pipe(as(carol)) },
      ]);
      expect(yield* Signature.verifyMessage({ address: safe, message: "hello", signature })).toBe(
        true,
      );
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("works for a Safe that a Safe owns: %s", (version) =>
    Effect.gen(function* () {
      const { safe: parent } = yield* Safes.make({ version, owners: [alice.address], salt: 1n });
      const { safe } = yield* Safes.make({ version, owners: [parent] });
      const nested = Safe.signer(safe).pipe(Layer.provide(safeOf(parent, alice)));
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay(6n)]);
        // the parent executes it, and its owner sent that
        const { execution } = said(pending);
        expect(execution).toMatchObject({ _tag: "Handle", kind: "safe", from: parent });
        expect(said(execution!).execution).toMatchObject({ from: alice.address });
        const [receipt] = yield* Tx.wait(pending);
        expect(receipt!.to).toBe(parent);
        expect(yield* Safe.status(pending)).toMatchObject({ _tag: "Executed" });
      }).pipe(Effect.provide(nested));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(6n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("waits for the owners of a Safe that owns it", () =>
    Effect.gen(function* () {
      const { safe: parent } = yield* Safes.make({ owners: ABC, threshold: 2, salt: 1n });
      const { safe } = yield* Safes.make({ owners: [parent] });
      const nested = Safe.signer(safe).pipe(Layer.provide(safeOf(parent, alice)));
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay(6n)]);
        const waiting = yield* Effect.forkChild(Tx.wait(pending));
        const [found] = yield* Safe.waiting(parent);
        const signed = yield* Safe.sign(found!).pipe(as(bob));
        yield* Safe.execute(signed).pipe(as(bob));
        const [receipt] = yield* Fiber.join(waiting);
        expect(receipt!.from).toBe(bob.address);
      }).pipe(Effect.provide(nested));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(6n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("sends several calls one by one on a chain with nothing to run them as one", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, missing: ["multiSendCallOnly"] });
      yield* Effect.gen(function* () {
        const calls = [pay(1n), pay(2n)];
        const asOne = yield* Effect.flip(Tx.submit(calls));
        expect(asOne).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Atomic" } });
        expect((asOne as Error).message).toContain("has no MultiSendCallOnly");
        expect(yield* Tx.send(calls)).toHaveLength(2);
      }).pipe(Effect.provide(safeOf(safe, alice)));
      expect((yield* Safe.info(safe)).nonce).toBe(2);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("sends nothing of a list when it refuses one of its calls", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const owner = counted(alice);
      const lists = [
        ["Creation", Tx.send([pay(1n), { data: ProbeCode.creation }])],
        ["Signing", Tx.send([pay(1n), pay(2n)]).pipe(Tx.fields([{}, { gas: 50_000n }]))],
      ] as const;
      for (const [reason, sending] of lists) {
        const refused = yield* Effect.flip(sending as Effect.Effect<unknown, unknown, any>).pipe(
          Effect.provide(Safe.signer(safe).pipe(Layer.provide(owner.layer))),
        );
        expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: reason } });
      }
      expect(owner.asked).toEqual([]);
      expect((yield* Safe.info(safe)).nonce).toBe(0);
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(0n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("refuses what a Safe has no place for, before anything is signed", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const owner = counted(alice);
      const signer = Safe.signer(safe).pipe(Layer.provide(owner.layer));
      const refused = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.flip(effect.pipe(Effect.provide(signer)) as Effect.Effect<A, E>);
      const one = Tx.submit([pay(1n)]);
      const two = Tx.submit([pay(1n), pay(2n)]);
      // a field it never takes, alone or not
      for (const asked of [
        one.pipe(Tx.fields({ gas: 50_000n })),
        one.pipe(
          Tx.fields({ sidecar: new Blob.Sidecar({ blobs: [], commitments: [], proofs: [] }) }),
        ),
        one.pipe(Tx.fields({ nonce: 0, maxFeePerGas: 1n })),
        two.pipe(Tx.fields([{ nonce: 0 }, { gas: 50_000n }])),
      ]) {
        expect(yield* refused(asked)).toMatchObject({
          _tag: "TxUnsupported",
          reason: { _tag: "Signing" },
        });
      }
      // two places in the queue: each call may go to its own
      for (const fields of [
        [{ nonce: 0 }, { nonce: 1 }],
        [{ nonce: 0 }, {}],
      ]) {
        const nonces = yield* refused(two.pipe(Tx.fields(fields)));
        expect(nonces).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Atomic" } });
      }
      expect(
        yield* refused(
          one.pipe(Tx.capabilities({ paymasterService: { url: "https://example.com" } })),
        ),
      ).toMatchObject({
        _tag: "TxUnsupported",
        reason: { _tag: "Capability" },
      });
      const creation = yield* refused(Tx.submit([{ data: ProbeCode.creation }]));
      expect(creation).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Creation" } });
      expect(yield* refused(one.pipe(Tx.from(bob.address)))).toMatchObject({
        _tag: "SignerError",
        reason: { _tag: "Unauthorized" },
      });
      const elsewhere = Signer.Sender.use((sender) =>
        sender.submit({
          calls: [{ to: nobody, data: "0x", value: 0n }],
          atomic: true,
          from: safe,
          chainId: 1,
        }),
      );
      expect(yield* refused(elsewhere)).toMatchObject({ reason: { _tag: "ChainMismatch" } });
      const signing = Signer.Sender.use((sender) =>
        sender.signTransaction(safe, { to: nobody, data: "0x", value: 0n }, {}),
      );
      expect(yield* refused(signing)).toMatchObject({
        _tag: "TxUnsupported",
        reason: { _tag: "Signing" },
      });
      expect(owner.asked).toEqual([]);
      expect((yield* Safe.info(safe)).nonce).toBe(0);
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("refuses Tx.delegate: neither the Safe nor its owner takes the code", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* Anvil.setCode(simple7702.address, simple7702.code);
      const owner = counted(alice);
      // the key of the owner is the one that would sign the authorization
      for (const make of [Safe.signer, Safe.proposer]) {
        const refused = yield* Tx.submit([pay(1n)]).pipe(
          Tx.delegate(simple7702.address),
          Effect.provide(make(safe).pipe(Layer.provideMerge(owner.layer))),
          Effect.flip,
        );
        expect(refused).toMatchObject({ _tag: "TxUnsupported", reason: { _tag: "Signing" } });
      }
      expect(owner.asked).toEqual([]);
      expect((yield* Safe.info(safe)).nonce).toBe(0);
      expect(yield* Delegation.get(alice.address)).toEqual(Option.none());
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("says what is wrong with an address that is no Safe, as a signer does", () =>
    Effect.gen(function* () {
      // a function of the Safe itself too: it may be deployed later
      for (const call of [pay(1n), Safe.Contract(dan.address).changeThreshold(1n)]) {
        const refused = yield* Effect.flip(
          Tx.submit([call]).pipe(Effect.provide(safeOf(dan.address, alice))),
        );
        expect(refused).toMatchObject({ _tag: "SignerError" });
        expect((refused as Error).message).toContain("is no Safe");
      }
      expect(yield* Effect.flip(Safe.status(yield* other))).toMatchObject({
        _tag: "SafeError",
        reason: { _tag: "Unreadable" },
      });
    }).pipe(Effect.provide(SafeQueue.memory)),
  );
});

/** The pending of a signer that is no Safe. */
const other: Effect.Effect<Tx.Pending> = Effect.succeed({
  _tag: "Handle",
  kind: "eip5792",
  id: "0x01" as Hex.Hex,
  from: alice.address as Address.Address,
  chainId: ANVIL,
});
