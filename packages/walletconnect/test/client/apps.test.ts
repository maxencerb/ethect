/**
 * The apps of phones as wallets of a list: each has a code, a session and an end of its own, and
 * says what the page has to show for it.
 */
import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Result,
  Scope,
  Stream,
} from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import type * as Address from "@ethect/core/Address";
import * as Connection from "@ethect/core/Connection";
import * as Signer from "@ethect/core/Signer";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import * as Channel from "../../src/protocol/channel.ts";
import { keyOf } from "../../src/protocol/hex.ts";
import * as Keys from "../../src/protocol/keys.ts";
import * as Uri from "../../src/protocol/uri.ts";
import { Relay } from "../../src/relay.ts";
import { chains, metadata, start, store } from "../harness/app.ts";
import { memory, requested } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import { alice, approving, bob, scan } from "../harness/wallet.ts";

const rainbow: WalletConnect.App = {
  id: "me.rainbow",
  name: "Rainbow",
  icon: "data:image/svg+xml,rainbow",
  link: "https://rnbwapp.com",
  get: { ios: "https://apps.apple.com/app/id1457119021", site: "https://rainbow.me" },
};
const zerion: WalletConnect.App = {
  id: "io.zerion.wallet",
  name: "Zerion",
  link: "https://wallet.zerion.io/",
};

/** A page that lists two apps, and WalletConnect for any other. */
const page = (
  relay: Relay.Relay["Service"],
  kept: KeyValueStore.KeyValueStore,
  initial: Connection.State = { _tag: "Disconnected" },
) =>
  Connection.layer({ initial }).pipe(
    Layer.provideMerge(Wallets.all([WalletConnect.apps([rainbow, zerion]), WalletConnect.wallets])),
    Layer.provideMerge(WalletConnect.onRelay({ metadata, chains })),
    Layer.provide(Layer.succeed(Relay.Relay)(relay)),
    Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(kept)),
  );

/** The same, on a relay and a store that nobody else has. */
const alone = Layer.unwrap(
  Effect.gen(function* () {
    return page(yield* memory, yield* store);
  }),
);

const entry = (id: string) => Effect.map(Wallets.find(id), Option.getOrThrow);

/** What a button of the list does. */
const connect = (id: string) => Effect.flatMap(entry(id), Connection.connect);

const ask = (id: string, method: string, params?: unknown) =>
  Effect.gen(function* () {
    const provider = yield* (yield* entry(id)).provider;
    return yield* requested(provider, params === undefined ? { method } : { method, params });
  });

const accountsOf = (id: string) => Effect.orDie(ask(id, "eth_accounts"));

/** All that the page has to show for a wallet, in order. */
const showing = (id: string) =>
  Effect.gen(function* () {
    const { shows } = yield* entry(id);
    const all = yield* Queue.unbounded<Wallets.Shown | undefined>();
    yield* Effect.forkScoped(
      Stream.runForEach(shows!, (now) => Queue.offer(all, Option.getOrUndefined(now))),
      { startImmediately: true },
    );
    return all;
  });

/** What it has to show for it now. */
const shown = (id: string) =>
  Effect.flatMap(entry(id), ({ shows }) =>
    Effect.map(Stream.runHead(shows!), (now) => Option.getOrUndefined(Option.getOrThrow(now))),
  );

/** The code of a wallet, once there is one. */
const code = (id: string) =>
  Effect.flatMap(entry(id), ({ shows }) =>
    shows!.pipe(
      Stream.filter(Option.isSome),
      Stream.map(({ value }) => value),
      Stream.filter((now) => now._tag === "Code"),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    ),
  );

/** What a wallet that says this of itself approves with. */
const as = (name: string, more: object = {}, accounts: ReadonlyArray<string> = [alice]) => ({
  namespaces: approving([1, 8453], accounts),
  controller: { publicKey: "", metadata: { name, icons: [], ...more } },
});

/** Connects an app, with a phone that says it is that app. */
const connected = (relay: Relay.Relay["Service"], id: string, name: string) =>
  Effect.gen(function* () {
    const connecting = yield* Effect.forkChild(connect(id));
    const { uri } = yield* code(id);
    const phone = yield* (yield* scan(relay, uri)).approve(as(name));
    yield* Fiber.join(connecting);
    yield* Effect.orDie(phone.settled);
    return phone;
  });

const state = (wanted: (state: Connection.State) => boolean) =>
  Connection.changes.pipe(Stream.filter(wanted), Stream.runHead, Effect.map(Option.getOrThrow));

const topics = Effect.map(WalletConnect.sessions, (all) => all.map(({ topic }) => topic));

const account = alice.toLowerCase() as Address.Address;

/** The first of the two, as a list shows it. */
const listed: Wallets.Info = {
  id: "me.rainbow",
  name: "Rainbow",
  icon: "data:image/svg+xml,rainbow",
  kind: "phone",
  get: { ios: "https://apps.apple.com/app/id1457119021", site: "https://rainbow.me" },
};

describe("the apps of phones in a list", () => {
  it.effect("are wallets with their name, their icon and where to get them", () =>
    Effect.gen(function* () {
      const [first, second, ...rest] = (yield* Wallets.get).map(Wallets.info);
      assert.deepStrictEqual(first, listed);
      assert.deepStrictEqual(second, { id: "io.zerion.wallet", name: "Zerion", kind: "phone" });
      assert.deepStrictEqual(
        rest.map(({ id, kind }) => [id, kind]),
        [["walletConnect", "any"]],
      );
      assert.isUndefined(yield* shown("me.rainbow"));
      assert.deepStrictEqual(yield* accountsOf("me.rainbow"), []);
    }).pipe(Effect.provide(alone)),
  );

  it.effect("show their code with the link that opens them on it", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const own = yield* showing("me.rainbow");
        const other = yield* showing("io.zerion.wallet");
        assert.isUndefined(yield* Queue.take(own));
        assert.isUndefined(yield* Queue.take(other));

        const connecting = yield* Effect.forkChild(connect("me.rainbow"));
        const now = yield* Queue.take(own);
        assert(now?._tag === "Code");
        assert.strictEqual(now.link, WalletConnect.link("https://rnbwapp.com", now.uri));
        // for a page that draws the code of whoever asked
        const drawn = Option.flatten(yield* Stream.runHead(WalletConnect.code));
        assert.deepInclude(Option.getOrThrow(drawn), { uri: now.uri, app: rainbow });

        yield* (yield* scan(relay, now.uri)).approve(
          as("🌈 rainbow", { icons: ["https://a.b/c"] }),
        );
        assert.deepStrictEqual(yield* Fiber.join(connecting), {
          _tag: "Connected",
          wallet: "me.rainbow",
          accounts: [account],
          chainId: 1,
        });
        assert.isUndefined(yield* Queue.take(own));
        assert.strictEqual(yield* Queue.size(other), 0);
        // it is that app: its face in the list is the one that was picked
        assert.deepStrictEqual(Wallets.info(yield* entry("me.rainbow")), listed);
        const [session] = yield* WalletConnect.sessions;
        assert.deepStrictEqual(session?.app, rainbow);
      }).pipe(Effect.scoped, Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("show their code alone when what their links begin with would open no app", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const links = [
        "http://wallet.example",
        "tel:1",
        "wallet",
        "wallet://a?b=",
        "https://a b.example",
      ];
      const apps = links.map((link, index) => ({ id: `app-${index}`, name: "An app", link }));
      const { id } = apps[0]!;
      const list = (source: ReturnType<typeof WalletConnect.apps>) =>
        source.pipe(
          Layer.provideMerge(WalletConnect.onRelay({ metadata, chains })),
          Layer.provide(Layer.succeed(Relay.Relay)(relay)),
          Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(kept)),
        );
      yield* Effect.gen(function* () {
        for (const app of apps) {
          const asking = yield* Effect.forkChild(ask(app.id, "eth_requestAccounts"));
          const now = yield* code(app.id);
          assert.isUndefined(now.link, app.link);
          assert.match(now.uri, /^wc:/);
          if (app.id !== id) yield* Fiber.interrupt(asking);
          else {
            const phone = yield* (yield* scan(relay, now.uri)).approve(as("An app"));
            yield* Effect.orDie(Fiber.join(asking));
            const signing = yield* Effect.forkChild(ask(id, "personal_sign", ["0x00", alice]));
            yield* phone.next;
            yield* settled;
            assert.isUndefined(yield* shown(id));
            yield* Fiber.interrupt(signing);
          }
        }
      }).pipe(Effect.provide(list(WalletConnect.apps(apps))));
    }),
  );

  it.effect("have two codes out at once, two sessions, and an end each", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const asking = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"));
        const first = yield* code("me.rainbow");
        const other = yield* Effect.forkChild(ask("io.zerion.wallet", "eth_requestAccounts"));
        const second = yield* code("io.zerion.wallet");
        assert.notStrictEqual(first.uri, second.uri);
        assert.strictEqual((yield* code("me.rainbow")).uri, first.uri);

        const two = yield* (yield* scan(relay, second.uri)).approve(as("Zerion", {}, [bob]));
        assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(other)), [bob]);
        // the one that waits still does, and has its code
        assert.isUndefined(asking.pollUnsafe());
        const one = yield* (yield* scan(relay, first.uri)).approve(as("Rainbow"));
        assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(asking)), [alice]);
        assert.sameMembers([...(yield* topics)], [one.topic, two.topic]);
        assert.deepStrictEqual(yield* accountsOf("walletConnect"), []);

        yield* (yield* entry("me.rainbow")).disconnect!;
        assert.strictEqual((yield* Queue.take(one.inbox)).method, "wc_sessionDelete");
        assert.deepStrictEqual(yield* topics, [two.topic]);
        assert.deepStrictEqual(yield* accountsOf("me.rainbow"), []);
        assert.deepStrictEqual(yield* accountsOf("io.zerion.wallet"), [bob]);
        assert.strictEqual(yield* Queue.size(two.inbox), 0);
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect(
    "keep the account there is until another one says yes, which ends the first alone",
    () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          // a phone that the app connected by itself, for no app of the list
          const { approval, uri } = yield* WalletConnect.connect();
          const apart = yield* (yield* scan(relay, uri)).approve(as("Another"));
          yield* approval;
          const first = yield* connected(relay, "me.rainbow", "Rainbow");

          const going = yield* Effect.forkChild(connect("io.zerion.wallet"));
          const next = yield* code("io.zerion.wallet");
          const during = yield* Connection.get;
          assert(during._tag === "Connecting" && during.replaces?._tag === "Connected");
          assert.strictEqual(during.replaces.wallet, "me.rainbow");
          assert.include(yield* topics, first.topic);

          const second = yield* (yield* scan(relay, next.uri)).approve(as("Zerion"));
          assert.strictEqual((yield* Fiber.join(going)).wallet, "io.zerion.wallet");
          assert.strictEqual((yield* Queue.take(first.inbox)).method, "wc_sessionDelete");
          assert.sameMembers([...(yield* topics)], [apart.topic, second.topic]);
          assert.strictEqual(yield* Queue.size(apart.inbox), 0);
        }).pipe(Effect.provide(page(relay, yield* store)));
      }),
  );

  for (const [what, end] of [
    [
      "refuses",
      (relay: Relay.Relay["Service"], uri: string) =>
        Effect.gen(function* () {
          yield* (yield* scan(relay, uri)).reject({ code: 5000, message: "User rejected." });
          return "SignerRejected";
        }),
    ],
    [
      "lets the time of its code go by",
      () => Effect.as(TestClock.adjust("305 seconds"), "SignerError"),
    ],
  ] as const) {
    it.effect(`keep the account there is when the person ${what} in the next one`, () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const first = yield* connected(relay, "me.rainbow", "Rainbow");
          const going = yield* Effect.forkChild(Effect.flip(connect("io.zerion.wallet")));
          const { uri } = yield* code("io.zerion.wallet");
          const tag = yield* end(relay, uri);
          assert.strictEqual((yield* Fiber.join(going))._tag, tag);
          assert.deepInclude(yield* Connection.get, { _tag: "Connected", wallet: "me.rainbow" });
          assert.isUndefined(yield* shown("io.zerion.wallet"));
          assert.deepStrictEqual(yield* topics, [first.topic]);
          assert.strictEqual(yield* Queue.size(first.inbox), 0);
        }).pipe(Effect.provide(page(relay, yield* store)));
      }),
    );
  }

  it.effect("take their code away as soon as its time is over", () =>
    Effect.gen(function* () {
      yield* Effect.forkChild(Effect.exit(connect("me.rainbow")));
      yield* code("me.rainbow");
      yield* TestClock.adjust("299 seconds");
      assert.strictEqual((yield* shown("me.rainbow"))?._tag, "Code");
      yield* TestClock.adjust("1 second");
      assert.isUndefined(yield* shown("me.rainbow"));
    }).pipe(Effect.provide(alone)),
  );

  it.effect("give up their own code alone when the person closes it", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const closing = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"));
        const { cancel } = yield* code("me.rainbow");
        const other = yield* Effect.forkChild(ask("io.zerion.wallet", "eth_requestAccounts"));
        const { uri } = yield* code("io.zerion.wallet");
        yield* cancel;
        const exit = yield* Fiber.await(closing);
        assert(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
        assert.isUndefined(yield* shown("me.rainbow"));
        assert.strictEqual((yield* code("io.zerion.wallet")).uri, uri);
        yield* (yield* scan(relay, uri)).approve(as("Zerion"));
        assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(other)), [alice]);
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("show a code again, in whichever turn the one before was given up", () =>
    Effect.gen(function* () {
      const { cancel } = yield* entry("me.rainbow");
      for (let turns = 0; turns < 5; turns++) {
        const asking = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"), {
          startImmediately: true,
        });
        yield* Effect.repeat(Effect.yieldNow, { times: turns });
        yield* cancel!;
        yield* settled;
        const exit = asking.pollUnsafe();
        assert(exit !== undefined && Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
        assert.isUndefined(yield* shown("me.rainbow"));
      }
      const asking = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"));
      yield* settled;
      assert.strictEqual((yield* shown("me.rainbow"))?._tag, "Code");
      assert.isUndefined(asking.pollUnsafe());
    }).pipe(Effect.provide(alone)),
  );

  it.effect("show no code for a program that gave up while the store was read", () =>
    Effect.gen(function* () {
      const kept = yield* store;
      const gate = yield* Deferred.make<void>();
      const slow = { ...kept, keys: Effect.andThen(Deferred.await(gate), kept.keys) };
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Effect.exit(connect("me.rainbow")));
        yield* settled;
        yield* Connection.cancel;
        const other = yield* Effect.forkChild(ask("io.zerion.wallet", "eth_requestAccounts"));
        yield* settled;
        yield* Deferred.succeed(gate, undefined);
        yield* settled;
        assert.isUndefined(yield* shown("me.rainbow"));
        assert.strictEqual((yield* shown("io.zerion.wallet"))?._tag, "Code");
        assert.isUndefined(other.pollUnsafe());
      }).pipe(Effect.provide(page(yield* memory, slow)));
    }),
  );

  it.effect("do not give up who asks right after", () =>
    Effect.gen(function* () {
      const kept = yield* store;
      const gate = yield* Deferred.make<void>();
      const slow = { ...kept, keys: Effect.andThen(Deferred.await(gate), kept.keys) };
      yield* Effect.gen(function* () {
        const before = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"));
        yield* settled;
        yield* (yield* entry("me.rainbow")).cancel!;
        const after = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"));
        yield* settled;
        yield* Deferred.succeed(gate, undefined);
        yield* settled;
        const exit = before.pollUnsafe();
        assert(exit !== undefined && Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
        assert.isUndefined(after.pollUnsafe());
        assert.strictEqual((yield* shown("me.rainbow"))?._tag, "Code");
      }).pipe(Effect.provide(page(yield* memory, slow)));
    }),
  );

  it.effect("have one code for all who ask while the one before is taken away", () =>
    Effect.gen(function* () {
      const kept = yield* store;
      const slow = {
        ...kept,
        set: (key: string, value: string) => Effect.delay(kept.set(key, value), "1 second"),
      } as KeyValueStore.KeyValueStore;
      const asks = Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"), {
        startImmediately: true,
      });
      yield* Effect.gen(function* () {
        const { cancel } = yield* entry("me.rainbow");
        yield* asks;
        yield* TestClock.adjust("1 second");
        const before = yield* code("me.rainbow");
        const closing = yield* Effect.forkChild(cancel!, { startImmediately: true });
        const asking = yield* asks;
        assert.isUndefined(closing.pollUnsafe());
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(closing);
        const { uri } = yield* code("me.rainbow");
        assert.notStrictEqual(uri, before.uri);
        const later = yield* asks;
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* code("me.rainbow")).uri, uri);
        yield* Effect.forkChild(cancel!);
        yield* TestClock.adjust("1 second");
        for (const asker of [asking, later]) {
          const exit = yield* Fiber.await(asker);
          assert(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
        }
        assert.isUndefined(yield* shown("me.rainbow"));
      }).pipe(Effect.provide(page(yield* memory, slow)));
    }),
  );

  it.effect("take their code away when they are disconnected", () =>
    Effect.gen(function* () {
      const asking = yield* Effect.forkChild(ask("me.rainbow", "eth_requestAccounts"));
      yield* code("me.rainbow");
      yield* (yield* entry("me.rainbow")).disconnect!;
      const exit = yield* Fiber.await(asking);
      assert(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
      assert.isUndefined(yield* shown("me.rainbow"));
    }).pipe(Effect.provide(alone)),
  );

  it.effect("show the latest of two codes that a program asked for", () =>
    Effect.gen(function* () {
      const codes = yield* Effect.forEach([1, 2], () =>
        Effect.gen(function* () {
          const { approval, uri } = yield* WalletConnect.connect({ app: rainbow });
          const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
          return { uri, waiting };
        }),
      );
      const [first, last] = codes;
      assert.notStrictEqual(first!.uri, last!.uri);
      const latest = Effect.gen(function* () {
        const drawn = Option.flatten(yield* Stream.runHead(WalletConnect.code));
        assert.strictEqual(Option.getOrThrow(drawn).uri, (yield* code("me.rainbow")).uri);
        return Option.getOrThrow(drawn).uri;
      });
      assert.strictEqual(yield* latest, last!.uri);
      yield* Fiber.interrupt(last!.waiting);
      assert.strictEqual(yield* latest, first!.uri);
    }).pipe(Effect.provide(alone)),
  );

  it.effect("take an app with a key that is `undefined`, which a program may give", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const app = { ...zerion, icon: undefined, get: { ios: undefined } };
      const { approval, uri } = yield* WalletConnect.connect({
        app: app as unknown as WalletConnect.App,
      }).pipe(Effect.provide(page(relay, kept)));
      assert.isDefined(approval);
      assert.isDefined(uri);
      const [name] = yield* Effect.orDie(kept.keys);
      const { app: written } = JSON.parse((yield* Effect.orDie(kept.get(name!)))!);
      assert.deepStrictEqual(written, { ...zerion, get: {} });
    }),
  );
});

describe("what waits in the app of a phone", () => {
  it.effect("is opened by a link with its id, from when the relay has it until its answer", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const phone = yield* connected(relay, "io.zerion.wallet", "Zerion");
        const all = yield* showing("io.zerion.wallet");
        assert.isUndefined(yield* Queue.take(all));
        const link = (id: unknown) =>
          `https://wallet.zerion.io/wc?requestId=${String(id)}&sessionTopic=${phone.topic}`;

        const params = ["0x00", alice];
        const signing = yield* Effect.forkChild(
          Effect.exit(ask("io.zerion.wallet", "personal_sign", params)),
        );
        const first = yield* Queue.take(phone.inbox);
        assert.deepStrictEqual(yield* Queue.take(all), { _tag: "App", link: link(first.id) });
        const paying = yield* Effect.forkChild(
          ask("io.zerion.wallet", "eth_sendTransaction", [{ from: alice, to: bob }]),
        );
        const second = yield* Queue.take(phone.inbox);
        assert.deepStrictEqual(yield* Queue.take(all), { _tag: "App", link: link(second.id) });

        yield* phone.answer(second, Result.succeed("0x12"));
        assert.strictEqual(yield* Effect.orDie(Fiber.join(paying)), "0x12");
        assert.deepStrictEqual(yield* Queue.take(all), { _tag: "App", link: link(first.id) });
        // the session ends with a request that has no answer
        yield* phone.end;
        yield* Fiber.join(signing);
        assert.isUndefined(yield* Queue.take(all));
      }).pipe(Effect.scoped, Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("is what `Connection.waiting` has the page draw, as the code was", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const drawn = Connection.waiting.pipe(
        Stream.map(Option.flatMap(({ shows, ...what }) => Option.map(shows, () => what))),
        Stream.filter(Option.isSome),
        Stream.runHead,
        Effect.map((now) => Option.getOrThrow(Option.flatten(now))),
      );
      yield* Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect("me.rainbow"));
        const { uri } = yield* code("me.rainbow");
        assert.deepInclude(yield* drawn, { wallet: "me.rainbow", for: "Connect" });
        const phone = yield* (yield* scan(relay, uri)).approve(as("Rainbow"));
        yield* Fiber.join(connecting);
        const signing = yield* Effect.forkChild(
          Signer.signMessage("Hello").pipe(Effect.provide(Signer.connected())),
        );
        const { succeed } = yield* phone.next;
        assert.deepInclude(yield* drawn, { wallet: "me.rainbow", for: "Sign" });
        yield* succeed(`0x${"11".repeat(65)}`);
        yield* Effect.orDie(Fiber.join(signing));
        const now = yield* Stream.runHead(Connection.waiting);
        assert.deepStrictEqual(now, Option.some(Option.none()));
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("is nothing that the wallet answers by itself", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const phone = yield* connected(relay, "me.rainbow", "Rainbow");
        const asking = yield* Effect.forkChild(
          ask("me.rainbow", "wallet_getCapabilities", [alice]),
        );
        const { succeed } = yield* phone.next;
        yield* settled;
        assert.isUndefined(yield* shown("me.rainbow"));
        yield* succeed({});
        assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(asking)), {});
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );
});

describe("a phone that scans with another app than the one picked", () => {
  const icon = "https://other.example/icon.png";

  it.effect("gives the wallet its own name and icon, and its own link, until it is gone", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect("me.rainbow"));
        const phone = yield* (yield* scan(relay, (yield* code("me.rainbow")).uri)).approve(
          as("Other wallet", {
            icons: [icon],
            redirect: { native: "other://", universal: "https://other.example/app" },
          }),
        );
        yield* Fiber.join(connecting);
        assert.deepStrictEqual(Wallets.info(yield* entry("me.rainbow")), {
          id: "me.rainbow",
          name: "Other wallet",
          icon,
          kind: "phone",
        });
        yield* Effect.forkChild(Effect.exit(ask("me.rainbow", "personal_sign", ["0x00", alice])));
        const { id } = yield* Queue.take(phone.inbox);
        yield* settled;
        assert.deepStrictEqual(yield* shown("me.rainbow"), {
          _tag: "App",
          link: `https://other.example/app/wc?requestId=${id}&sessionTopic=${phone.topic}`,
        });
        yield* Connection.disconnect;
        yield* settled;
        assert.deepStrictEqual(Wallets.info(yield* entry("me.rainbow")), listed);
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  for (const [redirect, link] of [
    [{ native: "other://" }, "other://wc?"],
    [{ native: "other://", universal: "http://other.example" }, "other://wc?"],
    [{ native: "javascript://%0aalert(1)" }, undefined],
    [{ universal: "data:text/html,<script>alert(1)</script>" }, undefined],
    [undefined, undefined],
  ] as const) {
    it.effect(`has ${link ?? "no link"} for ${JSON.stringify(redirect)}`, () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(connect("me.rainbow"));
          const phone = yield* (yield* scan(relay, (yield* code("me.rainbow")).uri)).approve(
            as("Other wallet", { redirect }),
          );
          yield* Fiber.join(connecting);
          // it gave none, and has not the one of the app that was picked
          assert.isUndefined((yield* entry("me.rainbow")).icon);
          yield* Effect.forkChild(Effect.exit(ask("me.rainbow", "personal_sign", ["0x00", alice])));
          yield* Queue.take(phone.inbox);
          yield* settled;
          const now = yield* shown("me.rainbow");
          if (link === undefined) return assert.isUndefined(now);
          assert(now?._tag === "App");
          assert.isTrue(now.link.startsWith(link));
        }).pipe(Effect.provide(page(relay, yield* store)));
      }),
    );
  }
});

/** A page that the browser closed with the code of an app on screen, and the wallet that read it. */
const closed = (app: WalletConnect.App) =>
  Effect.gen(function* () {
    const relay = yield* memory;
    const kept = yield* store;
    const scope = yield* Scope.make();
    const service = yield* Scope.provide(start(relay, kept), scope);
    const { approval, uri } = yield* service.connect({ app });
    yield* Effect.forkChild(Effect.exit(approval), { startImmediately: true });
    const proposal = yield* scan(relay, uri);
    yield* Scope.close(scope, Exit.void);
    return { relay, kept, proposal };
  });

describe("a page that is loaded again", () => {
  it.effect("finds the wallet that was picked, when the person approved meanwhile", () =>
    Effect.gen(function* () {
      const { kept, proposal, relay } = yield* closed(rainbow);
      yield* proposal.approve(as("Rainbow"));
      yield* Effect.gen(function* () {
        const now = yield* Connection.reconnect;
        assert.deepInclude(now, { _tag: "Connected", wallet: "me.rainbow", accounts: [account] });
        assert.deepStrictEqual(yield* accountsOf("io.zerion.wallet"), []);
        assert.deepStrictEqual(yield* accountsOf("walletConnect"), []);
      }).pipe(Effect.provide(page(relay, kept, { _tag: "Disconnected", asked: "me.rainbow" })));
    }),
  );

  it.effect("goes on with the older code of the same app, and of no other", () =>
    Effect.gen(function* () {
      for (const [picked, isAnswer] of [
        ["me.rainbow", true],
        ["io.zerion.wallet", false],
        ["walletConnect", false],
      ] as const) {
        const { kept, proposal, relay } = yield* closed(rainbow);
        yield* Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(connect(picked));
          yield* state(({ _tag }) => _tag === "Connecting");
          yield* WalletConnect.code.pipe(Stream.filter(Option.isSome), Stream.runHead);
          const phone = yield* proposal.approve(as("Rainbow"));
          yield* Effect.orDie(phone.settled);
          yield* settled;
          assert.strictEqual(connecting.pollUnsafe() !== undefined, isAnswer);
          assert.deepStrictEqual(yield* accountsOf("me.rainbow"), [alice]);
        }).pipe(Effect.provide(page(relay, kept)));
      }
    }),
  );

  it.effect("has each session in the wallet it was made for", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const phone = yield* connected(relay, "me.rainbow", "Rainbow").pipe(
        Effect.provide(page(relay, kept)),
      );
      yield* Effect.gen(function* () {
        const now = yield* Connection.reconnect;
        assert.deepInclude(now, { _tag: "Connected", wallet: "me.rainbow" });
        const [session] = yield* WalletConnect.sessions;
        assert.deepStrictEqual(session?.app, rainbow);
        assert.deepStrictEqual(yield* accountsOf("walletConnect"), []);
        yield* Effect.forkChild(Effect.exit(ask("me.rainbow", "personal_sign", ["0x00", alice])));
        const { id } = yield* Queue.take(phone.inbox);
        yield* settled;
        assert.deepStrictEqual(yield* shown("me.rainbow"), {
          _tag: "App",
          link: `https://rnbwapp.com/wc?requestId=${id}&sessionTopic=${phone.topic}`,
        });
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* topics, []);
      }).pipe(
        Effect.provide(
          page(relay, kept, {
            _tag: "Reconnecting",
            wallet: "me.rainbow",
            accounts: [account],
            chainId: 1,
          }),
        ),
      );
    }),
  );
});

/** What version 0.1.0-alpha.3 wrote: a session, and a code that waits for its wallet. */
const EARLIER = {
  session: {
    topic: "d1fb655f4b894b91836f1d7a2a75ed4c5154b3c06a10e6d40c87fed02f85be01",
    key: "d7e388402a255c53051acd614908199921ed94c5e5d033665d73ac03d557a3e0",
    relay: "memory",
    peer: {
      name: "Test wallet",
      description: "",
      url: "https://wallet.example.com",
      icons: ["https://wallet.example.com/icon.png"],
    },
    grants: [
      {
        accounts: [
          { address: alice, chainId: 1 },
          { address: alice, chainId: 8453 },
        ],
        methods: ["personal_sign", "eth_sendTransaction"],
        events: ["chainChanged", "accountsChanged"],
      },
    ],
    expiry: 604800,
    since: 0,
    applied: {},
    chainId: 1,
    selected: [],
    properties: {},
    scoped: {},
  },
  code: {
    key: "e815b7d2fd6c9003482ff913979c694cf26962d1f639fe6d5ce31976d792c737",
    secret: "b276b2494ee55bf0604b1a2a6719ec3a09194f06e2383bd73a1d5a5fdb5196ab",
    relay: "memory",
    proposal: 696,
    expiry: 300,
    chains: [1, 8453],
  },
};

describe("a store of an earlier version", () => {
  it.effect("has its session in `WalletConnect.wallets`, which asks the phone as before", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const { key, topic } = EARLIER.session;
      yield* Effect.orDie(
        kept.set(`walletconnect/app/session/${topic}`, JSON.stringify(EARLIER.session)),
      );
      yield* Effect.gen(function* () {
        const now = yield* Connection.reconnect;
        assert.deepInclude(now, { _tag: "Connected", wallet: "walletConnect" });
        assert.strictEqual((yield* entry("walletConnect")).name, "Test wallet");
        assert.deepStrictEqual(yield* accountsOf("me.rainbow"), []);

        const channel = yield* Channel.make(relay);
        yield* channel.listen({ topic, key: keyOf(key)! }, (request) =>
          Effect.orDie(
            channel.answer({ topic, key: keyOf(key)! }, request, Result.succeed("0x12")),
          ),
        );
        const signed = yield* ask("walletConnect", "personal_sign", ["0x00", alice]);
        assert.strictEqual(signed, "0x12");
        // the end of an app is none of it
        yield* (yield* entry("me.rainbow")).disconnect!;
        assert.deepStrictEqual(yield* topics, [topic]);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          page(relay, kept, {
            _tag: "Reconnecting",
            wallet: "walletConnect",
            accounts: [account],
            chainId: 1,
          }),
        ),
      );
    }),
  );

  it.effect("goes on with its code, for whichever wallet scanned it", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const { code } = EARLIER;
      const key = keyOf(code.key)!;
      const topic = Keys.topicOf(key);
      yield* Effect.orDie(kept.set(`walletconnect/app/code/${topic}`, JSON.stringify(code)));
      // what the page that is gone had asked
      yield* Effect.gen(function* () {
        const channel = yield* Channel.make(relay);
        yield* channel.listen({ topic, key }, () => Effect.void);
        const proposer = { publicKey: Keys.pairOf(keyOf(code.secret)!).public, metadata };
        yield* channel.ask(
          { topic, key },
          "wc_sessionPropose",
          { proposer },
          { id: code.proposal },
        );
      }).pipe(Effect.scoped);
      const uri = Uri.write({ topic, key, expiry: code.expiry });
      yield* (yield* scan(relay, uri)).approve(as("Rainbow"));
      yield* Effect.gen(function* () {
        const now = yield* Connection.reconnect;
        assert.deepInclude(now, { _tag: "Connected", wallet: "walletConnect" });
        assert.deepStrictEqual(yield* accountsOf("me.rainbow"), []);
      }).pipe(Effect.provide(page(relay, kept, { _tag: "Disconnected", asked: "walletConnect" })));
    }),
  );
});
