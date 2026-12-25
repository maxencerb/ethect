/**
 * What a program reads when its payment went no further than this side. It may ask again: no wallet
 * has the request. Of one that went out, nobody can say, and it is `Tx.Lost`.
 */
import { assert, describe, it } from "@effect/vitest";
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Scope } from "effect";
import { TestClock } from "effect/testing";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import { failure } from "../../src/client/provider.ts";
import { Relay } from "../../src/relay.ts";
import { start, store } from "../harness/app.ts";
import { memory, until } from "../harness/ask.ts";
import { bob } from "../harness/phone.ts";
import { scripted } from "../harness/signing.ts";
import { approving, scan } from "../harness/wallet.ts";

/** A payment on mainnet, and what the program reads when it fails. */
const failing = (signer: WalletConnect.Session["signer"]) =>
  Effect.flip(Tx.send({ to: bob, value: 1n })).pipe(
    Effect.provide(signer),
    Transport.on(1),
    Effect.provide(scripted({}).layer),
  );

const assertUnsent = (error: Effect.Success<ReturnType<typeof failing>>, reason: string) => {
  assert(error._tag === "SignerError", `${reason} is ${error._tag}`);
  assert.strictEqual(Option.getOrThrow(WalletConnect.reasonOf(error))._tag, reason);
};

/** An app with a session, on a relay a test can break. The app is closed with `close`. */
const connected = Effect.gen(function* () {
  const relay = yield* memory;
  const broken: {
    -readonly [Name in keyof Relay.Relay["Service"]]?: Relay.Relay["Service"][Name];
  } = {};
  const own: Relay.Relay["Service"] = {
    id: Effect.suspend(() => broken.id ?? relay.id),
    changes: relay.changes,
    publish: (message) => (broken.publish ?? relay.publish)(message),
    subscribe: (topic, receive) => (broken.subscribe ?? relay.subscribe)(topic, receive),
    refresh: relay.refresh,
  };
  const kept = yield* store;
  const page = yield* Scope.fork(yield* Effect.scope);
  const service = yield* Scope.provide(start(own, kept), page);
  const { approval, uri } = yield* service.connect();
  const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
  const session = yield* approval;
  yield* Effect.orDie(wallet.settled);
  return { broken, close: Scope.close(page, Exit.void), kept, own, service, session, wallet };
});

const relayError = (reason: Relay.Error["reason"]["_tag"]) =>
  new Relay.Error({ reason: { _tag: reason }, message: `The relay says ${reason}` });

describe("a payment that did not go out", () => {
  for (const reason of [
    "Unreachable",
    "ProjectId",
    "Refused",
    "TooLong",
    "Closed",
    "Storage",
  ] as const) {
    it.effect(`is said not to be sent when the relay fails with ${reason}`, () =>
      Effect.gen(function* () {
        const { broken, session, wallet } = yield* connected;
        broken.publish = () => Effect.fail(relayError(reason));
        const error = yield* failing(session.signer);
        assertUnsent(error, reason);
        assert.include(error.message, `The relay says ${reason}`);
        assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
      }),
    );
  }

  it.effect("is said not to be sent when the identity at the relay cannot be read", () =>
    Effect.gen(function* () {
      const { broken, session } = yield* connected;
      broken.id = Effect.fail(relayError("Storage"));
      assertUnsent(yield* failing(session.signer), "Storage");
    }),
  );

  it.effect("is said not to be sent once the session is over, or its layer closed", () =>
    Effect.gen(function* () {
      const one = yield* connected;
      yield* one.session.disconnect;
      assertUnsent(yield* failing(one.session.signer), "Ended");
      const other = yield* connected;
      yield* other.close;
      assertUnsent(yield* failing(other.session.signer), "Closed");
    }),
  );

  for (const [what, reason] of [
    ["ends", "Ended"],
    ["is closed with its layer", "Closed"],
  ] as const) {
    it.effect(`is said not to be sent when the session ${what} before it could go out`, () =>
      Effect.gen(function* () {
        const { broken, close, own, session, wallet } = yield* connected;
        const asked = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<string>();
        const id = yield* Effect.orDie(own.id);
        broken.id = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(gate));
        const paying = yield* Effect.forkChild(failing(session.signer));
        yield* Deferred.await(asked);
        yield* reason === "Ended" ? session.disconnect : close;
        yield* Deferred.succeed(gate, id);
        assertUnsent(yield* Fiber.join(paying), reason);
        const said = yield* Queue.clear(wallet.inbox);
        assert.notInclude(
          said.map(({ method }) => method),
          "wc_sessionRequest",
        );
      }),
    );

    it.effect(`is said not to be sent when the session ${what} before the relay is reached`, () =>
      Effect.gen(function* () {
        const { broken, close, kept, own } = yield* connected;
        yield* close;
        // the next start of the page, with no network: the topic is not listened to yet
        broken.subscribe = () => Effect.never;
        const page = yield* Scope.fork(yield* Effect.scope);
        const service = yield* Scope.provide(start(own, kept), page);
        yield* until(service, (sessions) => sessions.length === 1);
        const [session] = yield* service.sessions;
        const paying = yield* Effect.forkChild(failing(session!.signer));
        yield* Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow);
        yield* reason === "Ended" ? session!.disconnect : Scope.close(page, Exit.void);
        assertUnsent(yield* Fiber.join(paying), reason);
      }),
    );
  }

  it.effect("is said not to be sent when the wallet of the list has no session any more", () =>
    Effect.gen(function* () {
      const { session, service } = yield* connected;
      const context = yield* Layer.build(
        Layer.provide(WalletConnect.wallets, Layer.succeed(WalletConnect.WalletConnect)(service)),
      );
      const [entry] = yield* Context.get(context, Wallets.Wallets).get;
      const provider = yield* entry!.provider;
      // the session ends between the accounts, which are read first, and the payment
      const signer = Signer.wallet({
        ...provider,
        request: async (asked: Parameters<typeof provider.request>[0]) => {
          if (asked.method === "eth_sendTransaction") await Effect.runPromise(session.disconnect);
          return provider.request(asked);
        },
      } as typeof provider);
      const error = yield* failing(signer);
      assert(error._tag === "SignerError", error._tag);
      assert.strictEqual(error.reason._tag, "Disconnected");
      assert.include(error.message, "No wallet is connected");
    }),
  );
});

describe("a payment that went out", () => {
  it("is never said not to be sent", () => {
    const inDoubt = [
      relayError("Unconfirmed"),
      new WalletConnect.Error({ reason: { _tag: "NoAnswer" }, message: "No answer" }),
    ];
    for (const error of inDoubt) {
      assert.deepStrictEqual(failure(error).data, { _tag: error._tag, reason: error.reason });
    }
  });

  it.effect("carries the `timeout` of `Tx.send` to the phone, and is lost once it is over", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected;
      const sending = yield* Tx.send({ to: bob, value: 1n }, { timeout: "1 minute" }).pipe(
        Effect.provide(session.signer),
        Transport.on(1),
        Effect.provide(scripted({}).layer),
        Effect.flip,
        Effect.forkChild,
      );
      assert.strictEqual((yield* wallet.next).expiryTimestamp, 60);
      yield* TestClock.adjust("1 minute");
      const error = yield* Fiber.join(sending);
      assert(error._tag === "TxLost");
      assert.strictEqual(error.reason._tag, "TimedOut");
    }),
  );

  it.effect("is lost when the wallet does not answer, whatever the relay said of it", () =>
    Effect.gen(function* () {
      const { broken, session, wallet } = yield* connected;
      const silent = yield* Effect.forkChild(failing(session.signer));
      yield* wallet.next;
      yield* TestClock.adjust("905 seconds");
      broken.publish = () => Effect.fail(relayError("Unconfirmed"));
      const unconfirmed = yield* Effect.forkChild(failing(session.signer));
      yield* Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow);
      yield* TestClock.adjust("905 seconds");
      for (const fiber of [silent, unconfirmed]) {
        const error = yield* Fiber.join(fiber);
        assert(error._tag === "TxLost");
        assert.strictEqual(error.reason._tag, "Unanswered");
        assert(error.cause instanceof Signer.Error);
        assert.strictEqual(Option.getOrThrow(WalletConnect.reasonOf(error.cause))._tag, "NoAnswer");
      }
    }),
  );
});
