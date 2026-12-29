import { assert } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../../src/chains.ts";
import { parseTransaction } from "viem";
import {
  Address,
  type Hash,
  type Hex,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../../src/rpc.ts";
import { AnvilNode } from "../../../src/testing.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import { chain } from "../../harness/chains.ts";
import * as Counting from "../../harness/counting.ts";
import * as Leased from "../../harness/leased.ts";
import { hurry } from "../../harness/hurry.ts";
import { aLook } from "../../tx/kit.ts";
import {
  Alice,
  alice,
  ANVIL,
  bob,
  carol,
  keyOf,
  mined,
  pay,
  receipts,
  sent,
  submit,
  transactions,
} from "./kit.ts";

/** The broadcast a signer uses when nothing replaces it: `eth_sendRawTransaction`. */
const toNode = (raw: Hex.Hex) => Eth.sendRawTransaction(raw);

/** The nonce a signed transaction carries. */
const nonceOf = (raw: Hex.Hex) => parseTransaction(raw).nonce!;

const lost = new TransportError.TransportError({
  reason: { _tag: "ConnectionLost" },
  message: "The connection was lost",
});

anvil("the nonces of a local signer", (it) => {
  it.effect("an account with no funds is refused, and the next send has the same nonce", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      yield* Effect.gen(function* () {
        yield* Anvil.setBalance(alice.address, 0n);
        // its gas is set: the node refuses the transaction itself, not its estimate
        const transaction = { gas: 21_000n };
        const refused = yield* Effect.flip(
          submit(alice.address, [pay(bob.address)], { fields: transaction }),
        );
        assert.strictEqual(
          refused._tag === "SignerError" && refused.reason._tag,
          "InsufficientFunds",
        );
        assert.match(refused.message, /insufficient funds/i);

        yield* Anvil.setBalance(alice.address, 10n ** 18n);
        const pending = yield* sent(alice.address, [pay(bob.address)], { fields: transaction });
        assert.deepStrictEqual(pending.nonces, [0]);
        yield* receipts(pending);
      }).pipe(counter.provide);
      // each send asked for the fees, and beside them whether an earlier nonce is missing. The
      // refusal asked whether the nonce is used
      assert.strictEqual(counter.count("eth_getTransactionCount"), 3);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 2);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a transaction sent behind its back: the count asked beside the fees is past it", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      yield* Effect.gen(function* () {
        const first = yield* sent(alice.address, [pay(bob.address)]);
        assert.deepStrictEqual(first.nonces, [0]);
        // anvil has the account unlocked: this one does not go through the signer
        yield* Eth.sendTransactionSync({ from: alice.address, to: bob.address, value: 1n });

        const pending = yield* sent(alice.address, [pay(bob.address)]);
        assert.deepStrictEqual(pending.nonces, [2]);
        yield* receipts(pending);
      }).pipe(counter.provide);
      // nonce 0, then nonce 2: nothing was refused
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 2);
      assert.strictEqual(counter.count("eth_getTransactionCount"), 2);
      assert.strictEqual(yield* mined(alice.address), 3);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("the same with every field set: nonce too low, the count again, then through", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      yield* Effect.gen(function* () {
        const first = yield* sent(alice.address, [pay(bob.address)]);
        yield* Eth.sendTransactionSync({ from: alice.address, to: bob.address, value: 1n });

        const { nonce: _, ...fields } = first.fields![0]!;
        const pending = yield* sent(alice.address, [pay(bob.address)], { fields });
        assert.deepStrictEqual(pending.nonces, [2]);
        yield* receipts(pending);
      }).pipe(counter.provide);
      // nonce 0, then nonce 1 refused, then nonce 2
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 3);
      // the refused one may be the signer's own, mined after an answer that nobody heard: the block
      // that used the nonce has another one, and proves that it is not
      assert.strictEqual(counter.count("eth_getTransactionByHash"), 1);
      assert.strictEqual(counter.count("eth_getTransactionBySenderAndNonce"), 1);
      // the account's count was read at first, and again after the refusal
      const read = counter.requests.filter(
        ({ method, params }) =>
          method === "eth_getTransactionCount" && (params as [string, string])[1] === "pending",
      );
      assert.lengthOf(read, 2);
      assert.strictEqual(yield* mined(alice.address), 3);
    }).pipe(Effect.provide(Alice), hurry),
  );

  it.effect("sent twice by the platform, and a node that shows nothing: paid once", () =>
    Effect.gen(function* () {
      const nobody = Address.makeUnsafe(`0x${"c4".repeat(20)}`);
      let isBehind = true;
      // Chromium, when a connection closes before the answer: the program hears of the second copy
      const chromium = Effect.updateService(Transport.Transport, (inner) => ({
        ...inner,
        request: (method: string, params: Transport.Params) =>
          method === "eth_sendRawTransaction"
            ? Effect.andThen(
                Effect.exit(inner.request(method, params)),
                Effect.suspend(() => inner.request(method, params)),
              )
            : method === "eth_getTransactionByHash" && isBehind
              ? Effect.succeed(null)
              : inner.request(method, params),
      }));
      const counter = Counting.make();
      const pending = yield* sent(alice.address, [pay(nobody, 7n)]).pipe(chromium, counter.provide);
      isBehind = false;
      assert.deepStrictEqual(pending.nonces, [0]);
      yield* receipts(pending);
      assert.strictEqual(yield* Eth.getBalance(nobody), 7n);
      assert.strictEqual(
        new Set(
          counter.requests
            .filter(({ method }) => method === "eth_sendRawTransaction")
            .map(({ params }) => (params as ReadonlyArray<string>)[0]),
        ).size,
        1,
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a broadcast that fails twice, then works: the same bytes, one transaction", () =>
    Effect.gen(function* () {
      const tries: Array<Hex.Hex> = [];
      const flaky = Tx.Broadcast.of({
        send: (raw) =>
          Effect.suspend(() => (tries.push(raw) < 3 ? Effect.fail(lost) : toNode(raw))),
      });
      const pending = yield* sent(alice.address, [pay(bob.address)]).pipe(
        Effect.provideService(Tx.Broadcast, flaky),
      );
      assert.strictEqual(tries.length, 3);
      assert.strictEqual(new Set(tries).size, 1);
      assert.deepStrictEqual(pending.nonces, [0]);
      yield* receipts(pending);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), hurry),
  );

  it.effect("an answer that is lost: the node has it already, pending or mined", () =>
    Effect.gen(function* () {
      /**
       * The node gets the bytes, and the first answer never comes back. It is lost while the
       * transaction is `"pending"`, or once it is `"mined"`: the bytes are sent again after that.
       */
      const deaf = (lostWhen: "pending" | "mined") => {
        let heard = false;
        const held = (hash: Hash.Hash) =>
          lostWhen === "mined" ? Effect.orDie(Chain.mined(hash)) : Effect.void;
        return Tx.Broadcast.of({
          send: (raw) =>
            Effect.suspend(() => {
              if (heard) return toNode(raw);
              heard = true;
              return toNode(raw).pipe(Effect.tap(held), Effect.andThen(Effect.fail(lost)));
            }),
        });
      };
      const counter = Counting.make();
      yield* Effect.gen(function* () {
        // mined before it is sent again: "nonce too low", which is no refusal after a lost answer
        const minedOne = yield* sent(alice.address, [pay(bob.address)]).pipe(
          Effect.provideService(Tx.Broadcast, deaf("mined")),
        );
        assert.strictEqual(counter.count("eth_getTransactionByHash"), 1);
        // still pending when it is sent again: "already known", and the node shows it
        yield* Chain.automine(false);
        const pendingOne = yield* sent(alice.address, [pay(bob.address)]).pipe(
          Effect.provideService(Tx.Broadcast, deaf("pending")),
        );
        assert.strictEqual(counter.count("eth_getTransactionByHash"), 2);
        yield* Chain.mine();
        assert.deepStrictEqual([minedOne.nonces, pendingOne.nonces], [[0], [1]]);
        yield* receipts(pendingOne);
      }).pipe(counter.provide);
      // each was sent twice, and neither took a second nonce
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 4);
      // the count, once beside the fees of each
      assert.strictEqual(counter.count("eth_getTransactionCount"), 2);
      assert.strictEqual(yield* mined(alice.address), 2);
    }).pipe(Effect.provide(Alice), hurry),
  );

  it.effect("a fee bump with mining paused: the same nonce, more fees, the second is mined", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const stuck = yield* sent(alice.address, [pay(bob.address, 1n)]);
      const [first] = yield* transactions(stuck);
      const nonce = stuck.nonces![0]!;
      const bumped = yield* sent(alice.address, [pay(bob.address, 2n)], {
        fields: {
          nonce,
          maxFeePerGas: first!.maxFeePerGas! * 2n,
          maxPriorityFeePerGas: first!.maxPriorityFeePerGas! * 2n,
        },
      });
      assert.deepStrictEqual(bumped.nonces, [nonce]);
      assert.notStrictEqual(bumped.hashes[0], stuck.hashes[0]);
      // the counter is past that nonce already: the next send takes the one after
      const next = yield* sent(alice.address, [pay(bob.address, 3n)]);
      assert.deepStrictEqual(next.nonces, [nonce + 1]);

      yield* Chain.mine();
      const [receipt] = yield* receipts(bumped);
      assert.strictEqual(receipt!.status, "success");
      assert.isNull(yield* Eth.getTransactionReceipt(stuck.hashes[0]!));
      assert.strictEqual((yield* Eth.getTransactionByHash(bumped.hashes[0]!))!.value, 2n);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a nonce that is set moves the counter past it, once the node accepted it", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const ahead = yield* sent(alice.address, [pay(bob.address)], { fields: { nonce: 2 } });
      assert.deepStrictEqual(ahead.nonces, [2]);
      // 0 and 1 are missing: the node does not count 2 among what comes next. The counter does.
      assert.isBelow(yield* Eth.getTransactionCount(alice.address, "pending"), 3);
      // nothing above them is mined until they are sent
      const below = yield* sent(alice.address, [pay(bob.address), pay(bob.address)], {
        fields: [{ nonce: 0 }, { nonce: 1 }],
      });
      const next = yield* sent(alice.address, [pay(bob.address)]);
      assert.deepStrictEqual(next.nonces, [3]);
      yield* Chain.mine();
      yield* Effect.forEach([below, ahead, next], receipts);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("one refused after others left: what went out, and the nonce given back", () =>
    Effect.gen(function* () {
      const calls = [pay(bob.address, 1n), pay(bob.address, 2n), pay(bob.address, 3n)];
      const refusing = Tx.Broadcast.of({
        send: (raw) =>
          nonceOf(raw) === 1
            ? Effect.fail(RpcError.fromWire({ code: -32000, message: "transaction underpriced" }))
            : toNode(raw),
      });
      const partial = yield* Effect.flip(submit(alice.address, calls)).pipe(
        Effect.provideService(Tx.Broadcast, refusing),
      );
      assert.strictEqual(partial._tag, "TxPartial");
      const { failedAt, sent: went, message } = partial as Tx.Partial;
      assert.strictEqual(failedAt, 1);
      assert.deepStrictEqual(went.nonces, [0]);
      assert.strictEqual(went.hashes.length, 1);
      // what the one that left went out with, and nothing of those that did not leave
      const [left] = yield* transactions(went);
      assert.deepStrictEqual(went.fields, [
        {
          nonce: 0,
          gas: left!.gas,
          maxFeePerGas: left!.maxFeePerGas,
          maxPriorityFeePerGas: left!.maxPriorityFeePerGas,
        },
      ]);
      assert.match(message, /^1 call went out, and the second did not: .*transaction underpriced/);
      yield* receipts(went);
      const after = yield* sent(alice.address, [pay(bob.address)]);
      assert.deepStrictEqual(after.nonces, [1]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("one key on two anvils of one chain: a counter each", () =>
    Effect.gen(function* () {
      const other = yield* Leased.make();
      const onOther = Effect.provide(
        Transport.layer(local.pipe(Transport.http(other.httpUrl))).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      );
      const here = yield* sent(alice.address, [pay(bob.address), pay(carol.address)]);
      const there = yield* sent(alice.address, [pay(bob.address)]).pipe(onOther);
      const again = yield* sent(alice.address, [pay(bob.address)]);
      assert.deepStrictEqual([here.nonces, there.nonces, again.nonces], [[0, 1], [0], [2]]);
      // each node has mined what it was sent before its count is read
      yield* Effect.forEach([here, again], receipts);
      yield* receipts(there).pipe(onOther);
      assert.strictEqual(yield* mined(alice.address), 3);
      assert.strictEqual(yield* mined(alice.address).pipe(onOther), 1);
    }).pipe(Effect.scoped, Effect.provide(Alice)),
  );
});

anvil("Tx.Broadcast", (it) => {
  it.effect("given as a layer: the bytes go where it says, and the rest to the node", () =>
    Effect.gen(function* () {
      const other = yield* Leased.make();
      const relay = Transport.layer(local.pipe(Transport.http(other.httpUrl))).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      const ViaRelay = Layer.effect(Tx.Broadcast)(
        Effect.map(Layer.build(relay), (context) => ({
          send: (raw: Hex.Hex) => Effect.provide(toNode(raw), context),
        })),
      );
      const counter = Counting.make();
      const pending = yield* sent(alice.address, [pay(bob.address)]).pipe(
        Effect.provide(ViaRelay),
        counter.provide,
      );
      // the node of the program was asked everything but to take the transaction
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      assert.strictEqual(counter.count("eth_getTransactionCount"), 1);
      assert.strictEqual(yield* mined(alice.address), 0);
      // the relay has it: mined there, then counted there
      const there = Effect.provide(relay);
      yield* receipts(pending).pipe(there);
      assert.strictEqual(yield* mined(alice.address).pipe(there), 1);
    }).pipe(Effect.scoped, Effect.provide(Alice)),
  );

  it.effect("two processes on one key: a send goes on after what the other one sent", () =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.AnvilNode;
      // a process has a transport of its own, and so a counter of its own
      const other = yield* Layer.build(
        Transport.layer(local.pipe(Transport.http(node.httpUrl))).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      );
      const before = yield* Eth.getBalance(carol.address, "latest");
      yield* Chain.automine(false);
      const send = (value: bigint) => sent(alice.address, [pay(carol.address, value)]);
      const pendings = [
        yield* send(1n),
        yield* send(20n).pipe(Effect.provide(other)),
        yield* send(300n),
      ];
      assert.deepStrictEqual(
        pendings.flatMap(({ nonces }) => nonces),
        [0, 1, 2],
      );
      yield* Chain.mine();
      yield* Effect.forEach(pendings, receipts);
      assert.strictEqual((yield* Eth.getBalance(carol.address, "latest")) - before, 321n);
    }).pipe(
      Effect.provideService(Tx.Broadcast, { send: toNode }),
      Effect.scoped,
      Effect.provide(Alice),
    ),
  );
});

anvil("one key on several chains", (it) => {
  it.effect("signs for the chain of each transport, with a counter each", () =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.AnvilNode;
      const other = yield* Leased.make({ args: ["--chain-id", "31338"] });
      const chains = Transport.chains([
        local.pipe(Transport.http(node.httpUrl)),
        chain(31338).pipe(Transport.http(other.httpUrl)),
      ]).pipe(Layer.provide(FetchHttpClient.layer));
      const send = (chainId: number) =>
        sent(alice.address, [pay(bob.address)], { chainId }).pipe(
          Effect.flatMap((pending) => Effect.as(receipts(pending), pending)),
          Effect.andThen((pending) =>
            Effect.map(transactions(pending), ([transaction]) => ({
              nonce: pending.nonces![0],
              chainId: transaction!.chainId,
            })),
          ),
          Transport.on(chainId),
        );
      const sends = yield* Effect.all([send(ANVIL), send(31338), send(31338), send(ANVIL)]).pipe(
        Effect.provide(chains),
      );
      assert.deepStrictEqual(sends, [
        { nonce: 0, chainId: ANVIL },
        { nonce: 0, chainId: 31338 },
        { nonce: 1, chainId: 31338 },
        { nonce: 1, chainId: ANVIL },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Alice)),
  );
});

anvil("pipelined nonces", (it) => {
  const Fast = Signer.privateKey(keyOf(alice), {
    nonces: Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" }),
  });

  /**
   * A broadcast that refuses the transaction at `nonce`, the first time it
   * comes, once `after` others were accepted. Those at `held` and above wait
   * until another one was accepted at the nonce that was refused, and the
   * refusal waits for the first of them. None is over before so many are on
   * their way `together`, and one more had the time to come.
   */
  const refusingOnce = (nonce: number, { after = 0, held = Infinity, together = 0 } = {}) => {
    let refused = false;
    let retaken = false;
    let waiting = held === Infinity;
    let inFlight = 0;
    const seen = { most: 0, accepted: 0 };
    const until = (isOver: () => boolean) =>
      Effect.repeat(Effect.sleep("5 millis"), { until: isOver });
    const broadcast = Tx.Broadcast.of({
      send: (raw) =>
        Effect.gen(function* () {
          const at = nonceOf(raw);
          if (seen.most < together) {
            yield* until(() => seen.most >= together);
            yield* aLook;
          }
          if (at === nonce && !refused) {
            refused = true;
            yield* until(() => seen.accepted >= after && waiting);
            return yield* Effect.fail(
              RpcError.fromWire({ code: -32000, message: "transaction underpriced" }),
            );
          }
          if (at >= held) {
            waiting = true;
            yield* until(() => retaken);
          }
          const hash = yield* toNode(raw);
          seen.accepted++;
          if (at === nonce) retaken = true;
          return hash;
        }).pipe(
          (sending) =>
            Effect.suspend(() => {
              seen.most = Math.max(seen.most, ++inFlight);
              return sending;
            }),
          Effect.ensuring(Effect.sync(() => void inFlight--)),
        ),
    });
    return { broadcast, seen };
  };

  it.effect("fifty sends, sixteen on their way at once, fifty nonces in a row", () =>
    Effect.gen(function* () {
      const { broadcast, seen } = refusingOnce(-1, { together: 16 });
      const pendings = yield* Effect.forEach(
        Array.from({ length: 50 }, (_, index) => BigInt(index + 1)),
        (value) => sent(alice.address, [pay(bob.address, value)]),
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(Tx.Broadcast, broadcast));
      assert.deepStrictEqual(
        pendings.flatMap((pending) => pending.nonces ?? []).toSorted((a, b) => a - b),
        Array.from({ length: 50 }, (_, index) => index),
      );
      yield* Effect.forEach(pendings, receipts);
      assert.strictEqual(yield* mined(alice.address), 50);
      assert.strictEqual(seen.most, 16);
    }).pipe(Effect.provide(Fast)),
  );

  it.effect("a refusal in the middle: the next send takes the hole first", () =>
    Effect.gen(function* () {
      // Those above it are on their way until a later send takes its nonce. Were all of them over
      // before the next one asks for a nonce, nobody would seem to come, and the hole be filled
      const { broadcast } = refusingOnce(4, { held: 5 });
      const outcomes = yield* Effect.forEach(
        Array.from({ length: 50 }, (_, index) => BigInt(index + 1)),
        (value) => Effect.result(sent(alice.address, [pay(bob.address, value)])),
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(Tx.Broadcast, broadcast));
      const went = outcomes.flatMap((outcome) =>
        outcome._tag === "Success" ? [outcome.success] : [],
      );
      // one send was refused, and a later one took its nonce: no hole is left
      assert.strictEqual(went.length, 49);
      assert.deepStrictEqual(
        went.flatMap((pending) => pending.nonces ?? []).toSorted((a, b) => a - b),
        Array.from({ length: 49 }, (_, index) => index),
      );
      yield* Effect.forEach(went, receipts);
      assert.strictEqual(yield* mined(alice.address), 49);
    }).pipe(Effect.provide(Fast)),
  );

  /** Twenty sends that all take their nonce at once, the one at 10 refused: nothing comes to take it. */
  const withHole = (gap: "fill" | "leave") =>
    Effect.gen(function* () {
      const logs: Array<string> = [];
      const { broadcast } = refusingOnce(10, { after: 19 });
      const outcomes = yield* Effect.forEach(
        Array.from({ length: 20 }, (_, index) => BigInt(index + 1)),
        (value) => Effect.result(sent(alice.address, [pay(bob.address, value)])),
        { concurrency: "unbounded" },
      ).pipe(
        Effect.provideService(Tx.Broadcast, broadcast),
        Effect.provide(
          Signer.privateKey(keyOf(alice), {
            nonces: Signer.Nonces.pipelined({ inFlight: 20, gap }),
          }),
        ),
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
      );
      const refused = outcomes.filter((outcome) => outcome._tag === "Failure");
      assert.strictEqual(refused.length, 1);
      return logs;
    });

  it.effect(
    'a hole nothing came to take is filled with an empty transaction, with gap: "fill"',
    () =>
      Effect.gen(function* () {
        const logs = yield* withHole("fill");
        yield* Effect.repeat(mined(alice.address), { until: (count) => count === 20 });
        const block = yield* Eth.getBlockByNumber("latest", true);
        const filler = block!.transactions.find((transaction) => transaction.nonce === 10);
        assert.strictEqual(filler?.to, alice.address);
        assert.strictEqual(filler?.value, 0n);
        assert.strictEqual(filler?.input, "0x");
        assert.strictEqual(logs.length, 1);
        assert.include(logs[0], "level=WARN");
        assert.include(logs[0], `The nonce 10 of ${alice.address} on chain ${ANVIL}`);
      }),
  );

  it.effect('and left as it is with gap: "leave"', () =>
    Effect.gen(function* () {
      const logs = yield* withHole("leave");
      // ten are mined, once the node got to them, and nine wait behind the nonce that never left
      const count = yield* Effect.repeat(mined(alice.address), { until: (count) => count >= 10 });
      assert.strictEqual(count, 10);
      assert.strictEqual((yield* Txpool.status()).queued, 9);
      assert.deepStrictEqual(logs, []);
    }),
  );
});
