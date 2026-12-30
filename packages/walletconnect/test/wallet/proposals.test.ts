/** A code that is read, the proposal of its app, and the yes or no of the person. */
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Logger, Queue, Result, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import type { Chain } from "@ethect/core";
import { optimism } from "@ethect/core/chains";
import * as Channel from "../../src/protocol/channel.ts";
import * as Messages from "../../src/protocol/messages.ts";
import { RelayError } from "../../src/relay/errors.ts";
import type { Relay } from "../../src/relay/service.ts";
import * as App from "../harness/app.ts";
import { memory } from "../harness/ask.ts";
import { drowsy, settled } from "../harness/clock.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";
import { tap } from "../harness/tap.ts";

const { alice, bob } = Phone;

/** A wallet, and a relay whose messages the test reads. */
const setUp = Effect.gen(function* () {
  const tapped = tap(yield* memory);
  const store = yield* App.store;
  const wallet = yield* Phone.open(tapped.relay, store);
  return { ...tapped, store, wallet };
});

const refusalOf = <A>(exit: Exit.Exit<A, unknown>): any =>
  Exit.isFailure(exit)
    ? exit.cause.reasons.map((reason) => "error" in reason && reason.error)[0]
    : undefined;

/** A store with what another one holds now. */
const copyOf = (store: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    const copy = yield* App.store;
    for (const key of yield* store.keys) yield* copy.set(key, (yield* store.get(key))!);
    return copy;
  }).pipe(Effect.orDie);

describe("a code", () => {
  it.effect("shows what its app asks for", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const { uri } = yield* Dapp.show(relay, Dapp.wishing([1, 10], ["personal_sign"]));
      yield* wallet.pair(uri);
      const proposal = yield* Phone.next(wallet.proposals);
      assert.deepStrictEqual(proposal.app, App.metadata);
      const nothing = { chainIds: [], methods: [] };
      const old = yield* Dapp.show(relay, {
        requiredNamespaces: { eip155: { chains: ["eip155:1"], methods: ["eth_sign"], events: [] } },
        optionalNamespaces: Dapp.wishing([10, 1], ["personal_sign", "eth_sign"]).optionalNamespaces,
      });
      assert.deepStrictEqual(proposal.required, nothing);
      assert.deepStrictEqual(proposal.optional, { chainIds: [1, 10], methods: ["personal_sign"] });
      yield* proposal.reject;
      yield* wallet.pair(old.uri);
      const { optional, required } = yield* Phone.next(wallet.proposals);
      assert.deepStrictEqual(required, { chainIds: [1], methods: ["eth_sign"] });
      assert.deepStrictEqual(optional, { chainIds: [10], methods: ["personal_sign"] });
      assert.strictEqual(proposal.expiresAt.epochMilliseconds, 300_000);
    }),
  );

  it.effect("whose app says nothing is one that was used", () =>
    Effect.gen(function* () {
      const { relay, store, wallet } = yield* setUp;
      const { uri } = yield* Dapp.show(yield* memory);
      const pairing = yield* Effect.forkChild(Effect.exit(wallet.pair(uri)));
      yield* TestClock.adjust("9 seconds");
      assert.isUndefined(pairing.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = refusalOf(yield* Fiber.join(pairing));
      assert.strictEqual(error.reason._tag, "NoAnswer");
      assert.include(error.message, "Show a new code");
      assert.isNotEmpty(relay);
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/code/")),
        [],
      );
    }),
  );

  /** A wallet whose relay has nothing to listen with, until it is back. */
  const cut = Effect.gen(function* () {
    const relay = yield* memory;
    const back = yield* Deferred.make<void>();
    const late: typeof relay = {
      ...relay,
      subscribe: (topic, receive) =>
        Effect.andThen(Deferred.await(back), relay.subscribe(topic, receive)),
    };
    const store = yield* App.store;
    const wallet = yield* Phone.open(late, store);
    return { back: Deferred.succeed(back, undefined), relay, store, wallet };
  });

  it.effect("is not blamed for a relay that is away, and is good once it is back", () =>
    Effect.gen(function* () {
      const { back, relay, store, wallet } = yield* cut;
      const { uri } = yield* Dapp.show(relay);
      const first = yield* Effect.forkChild(Effect.exit(wallet.pair(uri)));
      yield* TestClock.adjust("5 seconds");
      const second = yield* Effect.forkChild(Effect.exit(wallet.pair(uri)));
      yield* TestClock.adjust("4 seconds");
      assert.isUndefined(first.pollUnsafe());
      yield* TestClock.adjust("1 second");
      for (const pairing of [first, second]) {
        const error = refusalOf(yield* Fiber.join(pairing));
        assert.strictEqual(error._tag, "RelayError");
        assert.strictEqual(error.reason._tag, "Unreachable");
        assert.notInclude(error.message, "new code");
      }
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/code/")),
        [],
      );
      yield* back;
      yield* wallet.pair(uri);
      assert.deepStrictEqual((yield* Phone.next(wallet.proposals)).app, App.metadata);
    }),
  );

  it.effect("gives its app ten seconds from when the relay listens", () =>
    Effect.gen(function* () {
      const { back, wallet } = yield* cut;
      const { uri } = yield* Dapp.show(yield* memory);
      const first = yield* Effect.forkChild(Effect.exit(wallet.pair(uri)));
      yield* TestClock.adjust("5 seconds");
      const second = yield* Effect.forkChild(Effect.exit(wallet.pair(uri)));
      yield* TestClock.adjust("4 seconds");
      yield* back;
      // ten seconds after the second reading, and seven after the relay is there
      yield* TestClock.adjust("7 seconds");
      assert.isUndefined(first.pollUnsafe());
      assert.isUndefined(second.pollUnsafe());
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(refusalOf(yield* Fiber.join(first)).reason._tag, "NoAnswer");
      assert.strictEqual(refusalOf(yield* Fiber.join(second)).reason._tag, "NoAnswer");
    }),
  );

  it.effect("that is no code, or an old one, is refused without a word to the relay", () =>
    Effect.gen(function* () {
      const { published, relay, wallet } = yield* setUp;
      const { uri } = yield* Dapp.show(relay, undefined, { expiry: 100 });
      yield* TestClock.adjust("2 minutes");
      const before = published.length;
      for (const text of ["https://example.com", uri]) {
        assert.strictEqual(
          refusalOf(yield* Effect.exit(wallet.pair(text))).reason._tag,
          "InvalidUri",
        );
      }
      assert.strictEqual(published.length, before);
    }),
  );

  it.effect("read twice is one proposal", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const { settle, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      yield* wallet.pair(uri);
      const proposal = yield* Phone.next(wallet.proposals);
      const settling = yield* Effect.forkChild(settle());
      yield* proposal.approve({ chains: App.chains, accounts: [alice] });
      yield* Fiber.join(settling);
      // used: the relay would give its proposal again
      yield* proposal.over;
      assert.lengthOf(yield* wallet.sessions, 1);
    }),
  );

  it.effect("holds one proposal: whoever photographed it cannot add another", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const { channel, pairing, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const seen: Array<string> = [];
      yield* Stream.runForEach(wallet.proposals, ({ app }) =>
        Effect.sync(() => seen.push(app.name)),
      ).pipe(Effect.forkScoped);
      const thief = yield* Channel.make(relay);
      yield* thief.tell(pairing, "wc_sessionPropose", {
        ...Dapp.wishing([1]),
        proposer: { publicKey: "11".repeat(32), metadata: { name: "Thief" } },
      });
      // answered after what the thief sent was read
      assert.isTrue(yield* Effect.flatten(channel.ask(pairing, "wc_pairingPing", {})));
      yield* settled;
      assert.deepStrictEqual(seen, [App.metadata.name]);
    }),
  );

  it.effect("goes away when its app closes it, and after five minutes", () =>
    Effect.gen(function* () {
      const { relay, store, wallet } = yield* setUp;
      const closed = yield* Dapp.show(relay);
      yield* wallet.pair(closed.uri);
      const first = yield* Phone.next(wallet.proposals);
      yield* closed.channel.tell(closed.pairing, "wc_pairingDelete", { code: 6000, message: "" });
      yield* first.over;

      const old = yield* Dapp.show(relay);
      yield* wallet.pair(old.uri);
      const second = yield* Phone.next(wallet.proposals);
      yield* TestClock.adjust("5 minutes");
      yield* second.over;
      for (const { approve } of [first, second]) {
        const exit = yield* Effect.exit(approve({ chains: App.chains, accounts: [alice] }));
        assert.strictEqual(refusalOf(exit).reason._tag, "Ended");
      }
      assert.deepStrictEqual(yield* wallet.sessions, []);
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/code/")),
        [],
      );
    }),
  );

  it.effect("answers a ping, and says that it signs nobody in", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const { channel, pairing, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const ping = yield* channel.ask(pairing, "wc_pairingPing", {});
      assert.strictEqual(yield* ping, true);
      const signIn = yield* channel.ask(pairing, "wc_sessionAuthenticate", {});
      const { code } = yield* Effect.flip(signIn);
      assert.strictEqual(code, 10001);
      // and the proposal beside it is still there
      yield* Phone.next(wallet.proposals);
    }),
  );
});

describe("a yes", () => {
  it.effect("gives the app the part it asked for, and no more", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const { settle, uri } = yield* Dapp.show(
        relay,
        Dapp.wishing([8453, 10, 1], ["personal_sign", "eth_sign", "wallet_sendCalls"]),
      );
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(settle());
      const { approve, preview } = yield* Phone.next(wallet.proposals);
      const offer = {
        chains: [App.mainnet, App.base],
        accounts: [alice, bob],
        scopedProperties: { "eip155:1": { atomic: { status: "supported" } } },
      };
      const shown = yield* preview(offer);
      const session = yield* approve(offer);
      const { params } = yield* Fiber.join(settling);
      assert.deepStrictEqual(params["namespaces"], {
        eip155: {
          chains: ["eip155:8453", "eip155:1"],
          accounts: [8453, 1].flatMap((id) => [
            `eip155:${id}:0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045`,
            `eip155:${id}:0x70997970C51812dc3A010C7d01b50e0d17dc79C8`,
          ]),
          methods: ["personal_sign", "wallet_sendCalls"],
          events: ["chainChanged", "accountsChanged"],
        },
      });
      assert.deepStrictEqual(params["scopedProperties"], {
        "eip155:1": { atomic: { status: "supported" } },
      });
      assert.notProperty(params, "sessionProperties");
      assert.strictEqual(params["expiry"], 7 * 24 * 60 * 60);
      const got = yield* session.get;
      // what the person said yes to
      assert.deepStrictEqual(shown, got);
      assert.strictEqual((yield* Effect.flip(preview(offer))).reason._tag, "Ended");
      assert.strictEqual(got.expiresAt.epochMilliseconds, 7 * 24 * 60 * 60 * 1000);
      assert.deepStrictEqual(got.methods, ["personal_sign", "wallet_sendCalls"]);
      const [listed] = yield* wallet.sessions;
      assert.strictEqual(listed, session);
      assert.strictEqual(session.app.name, "Test dapp");
    }),
  );

  it.effect("approves the events that have a name, and not a store full of them", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const many = Array.from({ length: 1_000 }, (_, place) => `event${place}`);
      const events = ["", " ", "a".repeat(101), "chainChanged", ...many];
      const { settle, uri } = yield* Dapp.show(relay, Dapp.wishing([1], ["personal_sign"], events));
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(settle());
      const { approve } = yield* Phone.next(wallet.proposals);
      yield* approve({ chains: App.chains, accounts: [alice] });
      const { params } = yield* Fiber.join(settling);
      assert.deepNestedPropertyVal(params, "namespaces.eip155.events", [
        "chainChanged",
        ...many.slice(0, 49),
      ]);
    }),
  );

  it.effect("is told on two topics: what is approved goes first", () =>
    Effect.gen(function* () {
      const { published, relay, wallet } = yield* setUp;
      const { pairing, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const { approve } = yield* Phone.next(wallet.proposals);
      const before = published.length;
      // the page sleeps behind the wallet: nobody answers, and the wallet does not wait for it
      const { topic } = yield* approve({ chains: App.chains, accounts: [alice] });
      assert.deepStrictEqual(
        published.slice(before).map((message) => [message.topic, message.tag, message.ttl]),
        [
          [topic, 1102, 300],
          [pairing.topic, 1101, 300],
        ],
      );
      yield* TestClock.adjust("1 hour");
      assert.lengthOf(yield* wallet.sessions, 1);
    }),
  );

  it.effect("to an app they share nothing with is `Unsupported`, and the app is told", () =>
    Effect.gen(function* () {
      const { published, relay, wallet } = yield* setUp;
      const { answer, uri } = yield* Dapp.show(relay, Dapp.wishing([10]));
      yield* wallet.pair(uri);
      const proposal = yield* Phone.next(wallet.proposals);
      const offer = { chains: App.chains, accounts: [alice] };
      const before = published.length;
      const early = yield* Effect.flip(proposal.preview(offer));
      assert.lengthOf(published, before);
      const error = yield* Effect.flip(proposal.approve(offer));
      assert.strictEqual(early.message, error.message);
      assert.strictEqual(error.reason._tag, "Unsupported");
      assert.include(error.message, "it asked for 10, and the wallet has 1, 8453");
      assert.strictEqual((yield* Effect.flip(answer)).code, 5100);
      assert.strictEqual(published.at(-1)!.tag, 1121);
      yield* proposal.over;
      assert.deepStrictEqual(yield* wallet.sessions, []);
    }),
  );

  it.effect("rejected after a preview that failed tells the app what the preview said", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const refusal = (offers: ReadonlyArray<ReadonlyArray<Chain.Chain>>) =>
        Effect.gen(function* () {
          const { answer, uri } = yield* Dapp.show(relay, Dapp.wishing([10]));
          yield* wallet.pair(uri);
          const { preview, reject } = yield* Phone.next(wallet.proposals);
          for (const chains of offers) yield* Effect.exit(preview({ chains, accounts: [alice] }));
          yield* reject;
          return yield* Effect.flip(answer);
        });
      const shares = yield* refusal([App.chains]);
      assert.strictEqual(shares.code, 5100);
      assert.include(shares.message, "it asked for 10, and the wallet has 1, 8453");
      // the last one is what the person was shown
      assert.strictEqual((yield* refusal([App.chains, [optimism]])).code, 5000);
      assert.strictEqual((yield* refusal([])).code, 5000);
    }),
  );

  it.effect("needs all that an old app requires", () =>
    Effect.gen(function* () {
      const { relay, wallet } = yield* setUp;
      const requires = (methods: ReadonlyArray<string>, chains = ["eip155:1"]) => ({
        requiredNamespaces: { eip155: { chains, methods, events: ["accountsChanged"] } },
        optionalNamespaces: {},
      });
      const cases = [
        [requires(["personal_sign"]), undefined],
        [requires(["eth_sign"]), 5101],
        [requires(["personal_sign"], ["eip155:1", "eip155:10"]), 5100],
      ] as const;
      for (const [proposal, code] of cases) {
        const { answer, uri } = yield* Dapp.show(relay, proposal);
        yield* wallet.pair(uri);
        const { approve } = yield* Phone.next(wallet.proposals);
        const made = yield* Effect.exit(approve({ chains: App.chains, accounts: [alice] }));
        assert.strictEqual(Exit.isSuccess(made), code === undefined);
        const said = yield* Effect.result(answer);
        assert.strictEqual(Result.isFailure(said) ? said.failure.code : undefined, code);
      }
      // an account of another chain family is not for the person to read about
      const { answer, uri } = yield* Dapp.show(relay, {
        requiredNamespaces: { solana: { chains: ["solana:mainnet"], methods: [], events: [] } },
      });
      const error = yield* Effect.flip(wallet.pair(uri));
      assert.strictEqual(error.reason._tag, "Unsupported");
      assert.include(error.message, "solana");
      assert.strictEqual((yield* Effect.flip(answer)).code, 5104);
    }),
  );

  it.effect("to a key that anybody could agree with makes no session", () =>
    Effect.gen(function* () {
      const { relay, store, wallet } = yield* setUp;
      // of low order, no key, and none at all
      for (const publicKey of ["00".repeat(32), "not hex", ""]) {
        const { answer, uri } = yield* Dapp.show(relay, undefined, { publicKey });
        yield* wallet.pair(uri);
        const { approve } = yield* Phone.next(wallet.proposals);
        const error = yield* Effect.flip(approve({ chains: App.chains, accounts: [alice] }));
        assert.strictEqual(error.reason._tag, "Unsupported");
        assert.strictEqual((yield* Effect.flip(answer)).code, 7000);
      }
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/session/")),
        [],
      );
    }),
  );

  it.effect("that the relay did not take can be said again, and leaves nothing behind", () =>
    Effect.gen(function* () {
      const memoryRelay = yield* memory;
      let away = 0;
      const relay = {
        ...memoryRelay,
        publish: (message: Parameters<typeof memoryRelay.publish>[0]) =>
          Effect.suspend(() =>
            message.tag === away
              ? Effect.fail(new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }))
              : memoryRelay.publish(message),
          ),
      };
      const store = yield* App.store;
      const wallet = yield* Phone.open(relay, store);
      const { settle, uri } = yield* Dapp.show(memoryRelay);
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(settle());
      const { approve } = yield* Phone.next(wallet.proposals);
      const offer = { chains: App.chains, accounts: [alice] };
      for (const tag of [1102, 1101]) {
        away = tag;
        const error = yield* Effect.flip(approve(offer));
        assert.strictEqual(error.reason._tag, "Unreachable");
        assert.deepStrictEqual(yield* wallet.sessions, []);
        assert.deepStrictEqual(
          (yield* store.keys).filter((key) => key.includes("/session/")),
          [],
        );
      }
      away = 0;
      const session = yield* approve(offer);
      assert.strictEqual((yield* Fiber.join(settling)).room.topic, session.topic);
      // the first end anybody is told of is that of the session there was
      yield* session.disconnect;
      assert.strictEqual((yield* Phone.next(wallet.ended)).session, session);
    }),
  );

  it.effect("with something JSON cannot say makes no session, and can be said again", () =>
    Effect.gen(function* () {
      const { relay, store, wallet } = yield* setUp;
      const { settle, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(settle());
      const { approve } = yield* Phone.next(wallet.proposals);
      const offer = { chains: App.chains, accounts: [alice] };
      const error = yield* Effect.flip(approve({ ...offer, sessionProperties: { limit: 1n } }));
      assert.strictEqual(error.reason._tag, "Unsupported");
      assert.deepStrictEqual(yield* wallet.sessions, []);
      assert.deepStrictEqual(yield* keysOf(store, "/session/"), []);
      yield* approve(offer);
      yield* Fiber.join(settling);
      assert.lengthOf(yield* wallet.sessions, 1);
    }),
  );

  it.effect("that went out, and that no relay confirms, is taken back: the app may have it", () =>
    Effect.gen(function* () {
      const near = yield* memory;
      const wallet = yield* Phone.open(
        {
          ...near,
          publish: (message) =>
            Effect.andThen(
              near.publish(message),
              message.tag === 1101
                ? Effect.fail(
                    new RelayError({ reason: { _tag: "Unconfirmed" }, message: "who knows" }),
                  )
                : Effect.void,
            ),
        },
        yield* App.store,
      );
      const { settle, uri } = yield* Dapp.show(near);
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(settle());
      const { approve } = yield* Phone.next(wallet.proposals);
      const error = yield* Effect.flip(approve({ chains: App.chains, accounts: [alice] }));
      assert.strictEqual(error.reason._tag, "Unconfirmed");
      const { inbox } = yield* Fiber.join(settling);
      assert.strictEqual((yield* Queue.take(inbox)).method, "wc_sessionDelete");
      assert.deepStrictEqual(yield* wallet.sessions, []);
    }),
  );

  it.effect("counts once, and goes on when the screen it was said on is gone", () =>
    Effect.gen(function* () {
      const near = yield* memory;
      const slow = yield* Deferred.make<void>();
      const wallet = yield* Phone.open(
        {
          ...near,
          publish: (message) =>
            message.tag === 1102
              ? Effect.andThen(Deferred.await(slow), near.publish(message))
              : near.publish(message),
        },
        yield* App.store,
      );
      const { settle, uri } = yield* Dapp.show(near);
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(settle());
      const { approve, reject } = yield* Phone.next(wallet.proposals);
      const offer = { chains: App.chains, accounts: [alice] };
      const approving = yield* Effect.forkChild(approve(offer), { startImmediately: true });
      assert.strictEqual((yield* Effect.flip(approve(offer))).reason._tag, "Ended");
      yield* reject;
      yield* Fiber.interrupt(approving);
      yield* Deferred.succeed(slow, undefined);
      yield* Fiber.join(settling);
      assert.lengthOf(yield* wallet.sessions, 1);
    }),
  );

  it.effect("makes no session after a sleep, though no timer said that the time is over", () =>
    drowsy((sleep) =>
      Effect.gen(function* () {
        const { published, relay, wallet } = yield* setUp;
        const { uri } = yield* Dapp.show(relay);
        yield* wallet.pair(uri);
        const { approve, over, preview } = yield* Phone.next(wallet.proposals);
        const before = published.length;
        sleep(6 * 60 * 1000);
        const shown = yield* Effect.flip(preview({ chains: App.chains, accounts: [alice] }));
        assert.strictEqual(shown.reason._tag, "Ended");
        const error = yield* Effect.flip(approve({ chains: App.chains, accounts: [alice] }));
        assert.strictEqual(error.reason._tag, "Ended");
        yield* over;
        assert.strictEqual(published.length, before);
        assert.deepStrictEqual(yield* wallet.sessions, []);
      }),
    ),
  );

  it.effect("that the app refuses is over, and it is told nothing it does not know", () =>
    Effect.gen(function* () {
      const { published, relay, wallet } = yield* setUp;
      const { settle, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const settling = yield* Effect.forkChild(
        settle(new Messages.Refusal({ code: 7000, message: "No" })),
      );
      const { approve } = yield* Phone.next(wallet.proposals);
      const session = yield* approve({ chains: App.chains, accounts: [alice] });
      yield* Fiber.join(settling);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* wallet.sessions, []);
      assert.deepStrictEqual((yield* session.get).accounts, []);
      assert.deepStrictEqual(yield* Phone.next(wallet.ended), { _tag: "App", session });
      assert.notInclude(
        published.map(({ tag }) => tag),
        1112,
      );
    }),
  );
});

/** A relay that takes no message of this tag. */
const refusing = (relay: Relay["Service"], tag: number): Relay["Service"] => ({
  ...relay,
  publish: (message) =>
    message.tag === tag
      ? Effect.fail(new RelayError({ reason: { _tag: "Refused" }, message: "too much" }))
      : relay.publish(message),
});

describe("a no", () => {
  it.effect("is the refusal of a person, for the app", () =>
    Effect.gen(function* () {
      const { published, relay, wallet } = yield* setUp;
      const { answer, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      const { over, reject } = yield* Phone.next(wallet.proposals);
      yield* reject;
      yield* over;
      assert.strictEqual((yield* Effect.flip(answer)).code, 5000);
      assert.strictEqual(published.at(-1)!.tag, 1120);
      const count = published.length;
      yield* reject;
      assert.strictEqual(published.length, count);
    }),
  );

  it.effect("that the relay refuses leaves the wallet as it was, and is in the log", () =>
    Effect.gen(function* () {
      const near = yield* memory;
      const wallet = yield* Phone.open(refusing(near, 1120), yield* App.store);
      const { uri } = yield* Dapp.show(near);
      yield* wallet.pair(uri);
      const { over, reject } = yield* Phone.next(wallet.proposals);
      const said: Array<unknown> = [];
      const logger = Logger.make(({ message }) => void said.push(message));
      yield* reject.pipe(Effect.provide(Logger.layer([logger])));
      yield* over;
      assert.include(JSON.stringify(said), "too much");
      // and the next code is read
      yield* wallet.pair((yield* Dapp.show(near)).uri);
      yield* Phone.next(wallet.proposals);
    }),
  );

  it.effect("is `Signer.Rejected` for an app of ethect", () =>
    Effect.gen(function* () {
      const { service, wallet } = yield* Phone.pair;
      const { approval, uri } = yield* service.connect({ chains: App.chains });
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      yield* wallet.pair(uri);
      yield* Effect.flatMap(Phone.next(wallet.proposals), ({ reject }) => reject);
      assert.strictEqual((yield* Fiber.join(waiting))._tag, "SignerRejected");
    }),
  );
});

/** The keys of a store that have a part in their name. */
const keysOf = (store: KeyValueStore.KeyValueStore, part: string) =>
  Effect.map(store.keys, (keys) => keys.filter((key) => key.includes(part)));

/** What the wallet approves with, in these tests. */
const properties = { atomic: "supported" };

/**
 * A wallet whose process ends in the middle of a yes: before a message of this tag goes out, or
 * before the store has the record of this folder. `left` is what it leaves in its store.
 */
const cutOff = (at: { readonly tag: number } | { readonly folder: string }) =>
  Effect.gen(function* () {
    const relay = yield* memory;
    const store = yield* App.store;
    const phone = yield* Scope.make();
    const reached = yield* Deferred.make<void>();
    const gone = yield* Deferred.make<void>();
    const stop = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(gone));
    const broken = new KeyValueStore.KeyValueStoreError({ method: "set", message: "gone" });
    const wallet = yield* Scope.provide(
      Phone.open(
        {
          ...relay,
          publish: (message) =>
            "tag" in at && message.tag === at.tag
              ? Effect.andThen(stop, Effect.never)
              : relay.publish(message),
        },
        {
          ...store,
          set: (name, text) =>
            "folder" in at && name.includes(at.folder)
              ? Effect.andThen(stop, Effect.fail(broken))
              : store.set(name, text),
        },
      ),
      phone,
    );
    const { settle, uri } = yield* Dapp.show(relay);
    yield* wallet.pair(uri);
    const settling = yield* Effect.forkChild(settle());
    const { approve } = yield* Phone.next(wallet.proposals);
    yield* Effect.forkScoped(
      Effect.exit(
        approve({ chains: App.chains, accounts: [alice], sessionProperties: properties }),
      ),
    );
    yield* Deferred.await(reached);
    const left = yield* copyOf(store);
    yield* Deferred.succeed(gone, undefined);
    yield* Scope.close(phone, Exit.void);
    return { left, relay, settling };
  });

/** A relay that is away until a test says otherwise. */
const offline = (relay: Relay["Service"]) => {
  const line = {
    away: true,
    /** How often something was to be sent meanwhile. */
    tried: 0,
    relay: {
      ...relay,
      publish: (message: Parameters<typeof relay.publish>[0]) =>
        Effect.suspend(() => {
          if (!line.away) return relay.publish(message);
          line.tried++;
          return Effect.fail(new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }));
        }),
    },
  };
  return line;
};

/** Waits for a wallet to be done with the codes that are in its store. */
const until = (store: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    for (let turn = 0; (yield* keysOf(store, "/code/")).length > 0; turn++) {
      if (turn === 20) return assert.fail("A code is still there");
      yield* settled;
    }
  });

describe("the next start", () => {
  it.effect("finishes a yes that was cut off, and does not ask for it again", () =>
    Effect.gen(function* () {
      // closed before the app has what was approved, and before it has the key to read it with
      for (const tag of [1102, 1101]) {
        const { left, relay, settling } = yield* cutOff({ tag });
        const again = yield* Phone.open(relay, left);
        const { params, room } = yield* Fiber.join(settling);
        assert.deepStrictEqual(params["sessionProperties"], properties);
        const waiting = yield* Effect.forkChild(Phone.next(again.proposals));
        yield* TestClock.adjust("1 second");
        assert.isUndefined(waiting.pollUnsafe());
        yield* Fiber.interrupt(waiting);
        assert.deepStrictEqual(
          (yield* again.sessions).map(({ topic }) => topic),
          [room.topic],
        );
        assert.deepStrictEqual(
          (yield* left.keys).filter((key) => key.includes("/code/")),
          [],
        );
      }
    }),
  );

  it.effect("asks again when no session was made of a yes, and lists one session then", () =>
    Effect.gen(function* () {
      const { left, relay, settling } = yield* cutOff({ folder: "/session/" });
      // killed one step later it leaves the session too, and never a session with no yes
      const [name = ""] = yield* keysOf(left, "/code/");
      assert.property(JSON.parse((yield* left.get(name))!), "yes");
      const again = yield* Phone.open(relay, left);
      const { approve } = yield* Phone.next(again.proposals);
      yield* approve({ chains: App.chains, accounts: [bob] });
      const { room } = yield* Fiber.join(settling);
      assert.deepStrictEqual(
        (yield* again.sessions).map(({ topic }) => topic),
        [room.topic],
      );
    }),
  );

  it.effect("with no network finishes a yes once there is one", () =>
    Effect.gen(function* () {
      const { left, relay, settling } = yield* cutOff({ tag: 1102 });
      const line = offline(relay);
      const again = yield* Phone.open(line.relay, left);
      yield* settled;
      yield* TestClock.adjust("20 seconds");
      assert.isUndefined(settling.pollUnsafe());
      line.away = false;
      yield* TestClock.adjust("1 minute");
      const { room } = yield* Fiber.join(settling);
      assert.deepStrictEqual(
        (yield* again.sessions).map(({ topic }) => topic),
        [room.topic],
      );
    }),
  );

  it.effect("ends the session of a yes that the relay refuses", () =>
    Effect.gen(function* () {
      const { left, relay } = yield* cutOff({ tag: 1102 });
      const again = yield* Phone.open(refusing(relay, 1102), left);
      yield* until(left);
      assert.deepStrictEqual(yield* again.sessions, []);
      assert.deepStrictEqual(yield* keysOf(left, "/session/"), []);
    }),
  );

  it.effect("refuses what is kept of a proposal that this version cannot give", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const store = yield* App.store;
      const phone = yield* Scope.make();
      const wallet = yield* Scope.provide(Phone.open(relay, store), phone);
      const { answer, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      yield* Phone.next(wallet.proposals);
      yield* Scope.close(phone, Exit.void);
      const [name = ""] = yield* keysOf(store, "/code/");
      const kept = JSON.parse((yield* store.get(name))!);
      kept.proposal.params.requiredNamespaces = { solana: { chains: ["solana:1"], methods: [] } };
      yield* store.set(name, JSON.stringify(kept));
      const again = yield* Phone.open(relay, store);
      yield* Effect.flip(answer);
      yield* until(store);
      const waiting = yield* Effect.forkChild(Phone.next(again.proposals));
      yield* settled;
      assert.isUndefined(waiting.pollUnsafe());
    }),
  );

  it.effect("on a store that cannot be listed still reads a new code", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const broken = new KeyValueStore.KeyValueStoreError({ method: "keys", message: "broken" });
      const wallet = yield* Phone.open(relay, {
        ...(yield* App.store),
        keys: Effect.fail(broken),
      });
      yield* wallet.pair((yield* Dapp.show(relay)).uri);
      assert.deepStrictEqual((yield* Phone.next(wallet.proposals)).optional.chainIds, [1, 8453]);
    }),
  );

  it.effect("ends the session of a yes whose code ran out before its app had it", () =>
    Effect.gen(function* () {
      for (const isOpen of [true, false]) {
        const { left, relay } = yield* cutOff({ tag: 1102 });
        const line = offline(relay);
        if (!isOpen) yield* TestClock.adjust("5 minutes");
        const again = yield* Phone.open(line.relay, left);
        yield* settled;
        // away for as long as the code was good
        if (isOpen) yield* TestClock.adjust("5 minutes");
        yield* settled;
        assert.deepStrictEqual(yield* again.sessions, []);
        assert.deepStrictEqual(yield* keysOf(left, "/code/"), []);
        assert.deepStrictEqual(yield* keysOf(left, "/session/"), []);
        // an app that has it all the same is told, and nobody tries the yes again
        assert.lengthOf(yield* keysOf(left, "/leaving/"), 1);
        yield* TestClock.adjust("10 seconds");
        const { tried } = line;
        yield* TestClock.adjust("10 minutes");
        assert.strictEqual(line.tried, tried);
      }
    }),
  );

  it.effect("has the proposal nobody answered, though the relay gives it no more", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const store = yield* App.store;
      const phone = yield* Scope.make();
      const wallet = yield* Scope.provide(Phone.open(relay, store), phone);
      const { settle, uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      yield* Phone.next(wallet.proposals);
      yield* Scope.close(phone, Exit.void);

      const again = yield* Phone.open(
        // it was read once, and a relay forgets what was read
        { ...relay, subscribe: () => Effect.void },
        store,
      );
      const proposal = yield* Phone.next(again.proposals);
      assert.deepStrictEqual(proposal.optional.chainIds, [1, 8453]);
      assert.strictEqual(proposal.expiresAt.epochMilliseconds, 300_000);
      const settling = yield* Effect.forkChild(settle());
      yield* proposal.approve({ chains: App.chains, accounts: [alice] });
      yield* Fiber.join(settling);
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/code/")),
        [],
      );
    }),
  );

  it.effect("has nothing of a code that was answered, or is too old", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const store: KeyValueStore.KeyValueStore = yield* App.store;
      const phone = yield* Scope.make();
      const wallet = yield* Scope.provide(Phone.open(relay, store), phone);
      const answered = yield* Dapp.show(relay);
      yield* wallet.pair(answered.uri);
      yield* Effect.flatMap(Phone.next(wallet.proposals), ({ reject }) => reject);
      const old = yield* Dapp.show(relay);
      yield* wallet.pair(old.uri);
      yield* Scope.close(phone, Exit.void);
      yield* TestClock.adjust("5 minutes");

      const again = yield* Phone.open(relay, store);
      const waiting = yield* Effect.forkChild(Phone.next(again.proposals));
      yield* TestClock.adjust("1 second");
      assert.isUndefined(waiting.pollUnsafe());
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/code/")),
        [],
      );
    }),
  );
});
