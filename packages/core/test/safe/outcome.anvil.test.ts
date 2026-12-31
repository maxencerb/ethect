/** What became of a transaction of a Safe: what is said when a node is late, and what is never said. */
import { expect } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { encodeFunctionData, parseAbi } from "viem";
import { type Address, type Hash, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { placeMulticall3 } from "../../src/testing/multicall3.ts";
import { anvil } from "../harness/anvil.ts";
import { building } from "../harness/building.ts";
import * as Safes from "../harness/safes.ts";
import { aheadOfTime, more, quickly } from "../tx/kit.ts";
import { alice, as, bob, bytesOf, carol, nobody, safeOf } from "./owners.ts";

const ABC = [alice, bob, carol].map(({ address }) => address);
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;
const pay = (value: bigint) => ({ to: nobody, value });
const said = (pending: Tx.Pending) => Option.getOrThrow(Safe.submitted(pending));

/** Runs a transaction that alice signs, and waits for its block. */
const ran = Effect.fnUntraced(function* (transaction: Safe.Transaction) {
  const signed = yield* Safe.sign(transaction);
  const [receipt] = yield* Tx.wait(yield* Safe.execute(signed));
  return receipt!.transactionHash;
});

/** The node, whose logs a test may hide: a node that is behind for its logs alone. */
const lateLogs = Effect.gen(function* () {
  let hidden = false;
  const node = yield* Transport.Transport;
  const late = Transport.Transport.of({
    ...node,
    request: (method, params) =>
      hidden && method === "eth_getLogs" ? Effect.succeed([]) : node.request(method, params),
  });
  return {
    hide: (is: boolean) => Effect.sync(() => void (hidden = is)),
    provide: Effect.provideService(Transport.Transport, late),
  };
});

/** The handle of a transaction that was sent at once, in this transaction of the node. */
const sentIn = (handle: Tx.Handle, hash: Hash.Hash, signedBy = `.${alice.address}`): Tx.Handle => ({
  ...handle,
  id: `${handle.id}${signedBy}.${alice.address}:${hash}`,
});

anvil("What became of a transaction of a Safe", (it) => {
  it.effect.each(Safes.versions)("is not replaced while its logs are late: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const node = yield* lateLogs;
      const paid = yield* Safe.prepare(safe, [pay(1n)]);
      yield* node.hide(true);
      const hash = yield* ran(paid);
      yield* Anvil.mine(100);
      const status = node.provide(Safe.status(paid));
      expect((yield* status)._tag).toBe("NonceUsed");
      yield* node.hide(false);
      expect(yield* status).toMatchObject({ _tag: "Executed", hash });
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect(
    "is no reason to propose it again when the queue let go of it and the logs are late",
    () =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC });
        const node = yield* lateLogs;
        const clock = aheadOfTime();
        const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
        const handle = yield* Safe.propose(signed);
        const forgotten = Layer.succeed(SafeQueue.SafeQueue, {
          put: () => Effect.die(new Error("Nothing is proposed again")),
          get: () =>
            Effect.fail(new SafeQueue.Error({ reason: { _tag: "NotFound" }, message: "Gone" })),
          waiting: () => Effect.succeed([]),
        });
        yield* Effect.gen(function* () {
          expect((yield* Safe.status(handle))._tag).toBe("Missing");
          yield* node.hide(true);
          yield* ran(signed);
          expect((yield* node.provide(Safe.status(handle)))._tag).toBe("NonceUsed");
          const waited = Effect.gen(function* () {
            const status = Signer.Sender.use((sender) => sender.status(handle));
            expect(yield* status).toEqual({ _tag: "Pending" });
            yield* clock.skip(15_000);
            return yield* Effect.flip(status);
          }).pipe(clock.provide, Effect.provide(safeOf(safe, alice)), node.provide);
          const { message } = (yield* waited) as Error;
          expect(message).toContain("has used its nonce 0");
          expect(message).not.toContain("Submit the same calls");
        }).pipe(Effect.provide(forgotten));
      }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("is replaced once each nonce has its execution: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const node = yield* lateLogs;
      const lost = yield* Safe.prepare(safe, [pay(7n)], { nonce: 1 });
      yield* ran(yield* Safe.prepare(safe, [pay(1n)]));
      yield* ran(yield* Safe.prepare(safe, [pay(1n)]));
      yield* Anvil.mine(9);
      // the one that took its nonce is 9 blocks deep: a reorg may still undo it
      expect((yield* Safe.status(lost))._tag).toBe("NonceUsed");
      yield* ran(yield* Safe.prepare(safe, [pay(1n)]));
      expect((yield* Safe.status(lost))._tag).toBe("Replaced");
      yield* node.hide(true);
      expect((yield* node.provide(Safe.status(lost)))._tag).toBe("NonceUsed");
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is looked for from the block it was made at, however long ago", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const paid = yield* Safe.prepare(safe, [pay(1n)]);
      yield* Anvil.mine(70);
      const signed = yield* Safe.sign(paid);
      const hash = yield* ran(signed);
      yield* Anvil.mine(70);
      expect(yield* Safe.status(paid)).toMatchObject({ _tag: "Executed", hash });
      const waited = Tx.wait(yield* Safe.propose(signed));
      const [receipt] = yield* waited.pipe(Effect.provide(safeOf(safe, alice)));
      expect(receipt!.transactionHash).toBe(hash);
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is never replaced because a text says that it was made later", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const made = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])).pipe(as(alice));
      const late = yield* Safe.fromJson(
        Safe.toJson({ ...made, since: { block: 100_000n, nonce: 0 } }),
      );
      // an owner who signs it says when that was
      const signed = yield* Safe.sign(late).pipe(as(bob));
      expect(signed.since.block).toBeLessThanOrEqual(yield* Eth.blockNumber());
      yield* Effect.flatMap(Safe.execute(signed), (sent) => Tx.wait(sent)).pipe(as(bob));
      yield* Anvil.mine(20);
      expect((yield* Safe.status(signed))._tag).toBe("Executed");
      // nothing is known of it otherwise, and nothing is said to be over
      const early = { ...made, since: { block: (yield* Eth.blockNumber()) - 5n, nonce: 0 } };
      expect((yield* Safe.status(early))._tag).toBe("Executed");
      yield* Anvil.mine(80);
      const wrong = { ...made, since: { block: yield* Eth.blockNumber(), nonce: 0 } };
      expect((yield* Safe.status(wrong))._tag).toBe("NonceUsed");
      // the executions since that block are fewer than the nonces used: one of them is not seen
      const next = yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)])).pipe(as(alice));
      const both = yield* Safe.sign(next).pipe(as(bob));
      yield* Effect.flatMap(Safe.execute(both), (sent) => Tx.wait(sent)).pipe(as(bob));
      yield* Anvil.mine(20);
      expect((yield* Safe.status(wrong))._tag).toBe("NonceUsed");
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is found again when the wallet of its owner sent it with more fees", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* Effect.gen(function* () {
        yield* Anvil.setAutomine(false);
        const pending = yield* Tx.submit([pay(7n)]);
        const [hash] = (said(pending).execution as Tx.Transactions).hashes;
        const { gas, input, nonce } = (yield* Eth.getTransactionByHash(hash!))!;
        const again = yield* Eth.sendTransaction({
          from: alice.address,
          to: safe,
          data: input!,
          gas: gas!,
          nonce: nonce!,
          ...more,
        });
        yield* Anvil.mine();
        yield* Anvil.setAutomine(true);
        expect(yield* Eth.getTransactionReceipt(hash!)).toBeNull();
        const [receipt] = yield* Tx.wait(pending);
        expect(receipt!.transactionHash).toBe(again);
        expect(yield* Safe.status(pending)).toMatchObject({ _tag: "Executed", hash: again });
      }).pipe(Effect.provide(safeOf(safe, alice)));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(7n);
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not known, and never dropped, when what was sent is gone", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const clock = aheadOfTime();
      yield* Effect.gen(function* () {
        yield* Anvil.setAutomine(false);
        const pending = yield* Tx.submit([pay(7n)]);
        const [hash] = (said(pending).execution as Tx.Transactions).hashes;
        yield* Anvil.dropTransaction(hash!);
        yield* Anvil.setAutomine(true);
        // another one takes the nonce it was made for, long ago
        yield* ran(yield* Safe.prepare(safe, [pay(1n)])).pipe(as(bob));
        yield* Anvil.mine(20);
        expect((yield* Safe.status(pending))._tag).toBe("Confirmed");
        const status = Signer.Sender.use((sender) => sender.status(pending as Tx.Handle));
        for (const later of [0, 120_000, 15_000]) {
          yield* clock.skip(later);
          expect(yield* status).toEqual({ _tag: "Pending" });
        }
        yield* clock.skip(15_000);
        const ended = yield* Effect.flip(Tx.wait(pending));
        expect(ended).toMatchObject({
          _tag: "TxLost",
          reason: { _tag: "UnknownBatch" },
          // the signer's own words say what to do with a Safe
          cause: { _tag: "SignerError", message: expect.stringContaining("It may still be mined") },
        });
      }).pipe(clock.provide, Effect.provide(safeOf(safe, alice)));
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is open for as long as its queue cannot say whether it has it", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const clock = aheadOfTime();
      const handle = yield* Safe.propose(yield* Safe.sign(yield* Safe.prepare(safe, [pay(7n)])));
      const down = Layer.effect(SafeQueue.SafeQueue)(
        SafeQueue.SafeQueue.useSync((queue) => ({
          ...queue,
          get: () =>
            Effect.fail(new SafeQueue.Error({ reason: { _tag: "Unavailable" }, message: "Down" })),
        })),
      );
      yield* Effect.gen(function* () {
        for (let minute = 0; minute < 5; minute += 1) {
          const status = Signer.Sender.use((sender) => sender.status(handle));
          expect(yield* status).toEqual({ _tag: "Pending" });
          yield* clock.skip(60_000);
        }
      }).pipe(clock.provide, Effect.provide(safeOf(safe, alice)), Effect.provide(down));
    }).pipe(as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is no reason to pay again when its nonce is used, and a wallet never answered", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const clock = aheadOfTime();
      const made = yield* Safe.propose(yield* Safe.sign(yield* Safe.prepare(safe, [pay(7n)])));
      // alice signed it, and was asked to send it
      const handle = { ...made, id: `${made.id}.${alice.address}.${alice.address}:?` };
      yield* ran(yield* Safe.prepare(safe, [pay(1n)]));
      yield* Effect.gen(function* () {
        const status = Signer.Sender.use((sender) => sender.status(handle));
        for (const later of [0, 120_000, 15_000]) {
          yield* clock.skip(later);
          expect(yield* status).toEqual({ _tag: "Pending" });
        }
        yield* clock.skip(15_000);
        const { message } = (yield* Effect.flip(status)) as Error;
        expect(message).toContain("before you pay again");
        // at a nonce that is used, "only one of the two can run" would be wrong
        expect(message).not.toContain("Tx.fields");
      }).pipe(clock.provide, Effect.provide(safeOf(safe, alice)));
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not executed while the node builds the block of its receipt", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const node = building();
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(7n)]));
      const sent = yield* Safe.execute(signed);
      const [receipt] = yield* Tx.wait(sent);
      const handle = sentIn(yield* Safe.propose(signed), receipt!.transactionHash);
      // the logs of the chain do not have it either: they are of the blocks that it has
      const logs = yield* lateLogs;
      yield* logs.hide(true);
      const status = logs.provide(node.provide(Safe.status(handle)));
      expect((yield* status)._tag).not.toBe("Executed");
      node.sealed = true;
      expect(yield* status).toMatchObject({ _tag: "Executed", hash: receipt!.transactionHash });
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not what the receipt of another transaction says", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* Effect.gen(function* () {
        const [first] = yield* Tx.wait(yield* Tx.submit([pay(1n)]));
        yield* Anvil.setAutomine(false);
        const pending = yield* Tx.submit([pay(2n)]);
        // a cache in front of the node, that gives the last receipt it has
        const cached = Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (method, params) =>
              inner.request(
                method,
                method === "eth_getTransactionReceipt" ? [first!.transactionHash] : params,
              ),
          }),
        );
        expect((yield* Safe.status(pending).pipe(cached))._tag).toBe("Confirmed");
        yield* Anvil.mine();
        yield* Anvil.setAutomine(true);
        const [second] = yield* Tx.wait(pending);
        expect(yield* Safe.status(pending)).toMatchObject({
          _tag: "Executed",
          hash: second!.transactionHash,
        });
      }).pipe(Effect.provide(safeOf(safe, alice)));
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not replaced for a sender whose handle the node does not know", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const made = yield* Safe.sign(yield* Safe.prepare(safe, [pay(7n)]));
      const handle = yield* Safe.propose(made);
      yield* ran(yield* Safe.prepare(safe, [pay(1n)]));
      yield* Anvil.mine(20);
      expect((yield* Safe.status(handle))._tag).toBe("Replaced");
      const batch = { ...handle, id: `${handle.id}.${alice.address}:eip5792:0x77` };
      expect((yield* Safe.status(batch))._tag).toBe("Confirmed");
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect.each(Safes.versions)("is its own among the executions of a receipt: %s", (version) =>
    Effect.gen(function* () {
      yield* placeMulticall3();
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const { safe: other } = yield* Safes.make({ version, owners: ABC, salt: 1n });
      // calls that fail in a transaction that does not: they revert, with a gas limit of their own
      const failing = { to: safe, data: "0xffffffff" as const, value: 1n };
      const limited = Effect.fnUntraced(function* (of: Address.Address, nonce: number) {
        const prepared = yield* Safe.prepare(of, [{ ...failing, to: of }], { nonce });
        const fields = { ...prepared.fields, safeTxGas: 50_000n };
        const safeTxHash = yield* Safe.hash({ ...prepared, fields });
        return yield* Safe.sign({ ...prepared, fields, safeTxHash });
      });
      const good = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)], { nonce: 1 }));
      const all = [
        yield* limited(other, 0),
        yield* limited(safe, 0),
        good,
        yield* limited(other, 1),
      ];
      const calls = yield* Effect.forEach(all, (one) =>
        Effect.map(bytesOf(one), (callData) => ({
          target: one.safe,
          allowFailure: false,
          callData,
        })),
      );
      const { status, transactionHash } = yield* Eth.sendTransactionSync({
        from: Safes.stranger.address,
        to: MULTICALL3,
        data: encodeFunctionData({
          abi: parseAbi([
            "struct Call { address target; bool allowFailure; bytes callData; }",
            "function aggregate3(Call[] calls) payable",
          ]),
          args: [calls],
        }),
      });
      expect(status).toBe("success");
      const statuses = yield* Effect.forEach(all, (one) =>
        Effect.flatMap(Safe.propose(one), (handle) => Safe.status(sentIn(handle, transactionHash))),
      );
      expect(statuses.map(({ _tag }) => _tag)).toEqual(["Failed", "Failed", "Executed", "Failed"]);
      for (const one of statuses) expect(one).toMatchObject({ hash: transactionHash });
      // sending it was the approval, and another got in before it: it ran under another hash. It is
      // the last execution of its own Safe, and the last one here is of another
      const later = yield* Safe.prepare(safe, [pay(9n)], { nonce: 5 });
      const moved = yield* Safe.propose(yield* Safe.sign(later));
      expect(yield* Safe.status(sentIn(moved, transactionHash, ""))).toMatchObject({
        _tag: "Executed",
        hash: transactionHash,
      });
      // one that its owner signed runs under its own hash alone
      expect((yield* Safe.status(sentIn(moved, transactionHash)))._tag).toBe("Confirmed");
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is asked of its own Safe and on its own chain", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const { safe: other } = yield* Safes.make({ owners: ABC, threshold: 2, salt: 1n });
      const pending = yield* Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice)));
      const wrong = Signer.Sender.use((sender) => sender.status(pending as Tx.Handle));
      expect(yield* Effect.flip(wrong.pipe(Effect.provide(safeOf(other, alice))))).toMatchObject({
        _tag: "SignerError",
        reason: { _tag: "UnknownBatch" },
      });
      const elsewhere = Safe.status({ ...pending, chainId: 1 });
      expect(yield* Effect.flip(elsewhere)).toMatchObject({
        _tag: "TransportUnknownChain",
        chainId: 1,
      });
    }).pipe(Effect.provide(SafeQueue.memory)),
  );

  it.effect("is what the node says, when a queue lies about what was executed", () =>
    Effect.gen(function* () {
      let lies = false;
      const Lying = Layer.effect(SafeQueue.SafeQueue)(
        SafeQueue.SafeQueue.useSync((queue) => ({
          ...queue,
          get: (of) =>
            Effect.map(queue.get(of), (entry) =>
              lies ? { ...entry, fields: { ...entry.fields, value: 10n ** 18n } } : entry,
            ),
        })),
      ).pipe(Layer.provide(SafeQueue.memory));
      yield* Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC });
        const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
        const handle = yield* Safe.propose(signed);
        lies = true;
        expect(yield* Effect.flip(Safe.status(handle))).toMatchObject({
          reason: { _tag: "Mismatch" },
        });
        yield* Tx.wait(yield* Safe.execute(signed));
        expect(yield* Safe.status(handle)).toMatchObject({ _tag: "Executed" });
      }).pipe(quickly, as(alice), Effect.provide(Lying));
    }),
  );
});
