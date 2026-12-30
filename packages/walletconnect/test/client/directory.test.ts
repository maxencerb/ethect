/**
 * The wallets of Reown's directory in a list: none is loaded until somebody wants them, the ones that
 * are connected are there from the start, and each is a wallet like any other.
 */
import { assert, describe, it } from "@effect/vitest";
import {
  Array as Arr,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Redacted,
  References,
  Scope,
  Stream,
} from "effect";
import * as HttpClient from "effect/http/HttpClient";
import { HttpClientError, TransportError } from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import * as Connection from "@ethect/core/Connection";
import * as Wallets from "@ethect/core/Wallets";
import * as registry from "../../src/apps.ts";
import * as List from "../../src/client/list.ts";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { chains, metadata, start, store } from "../harness/app.ts";
import { memory, requested } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import { alice, approving, scan } from "../harness/wallet.ts";

/** A wallet as the directory says it, in the form that its documentation has. */
const listing = (of: number, more: object = {}) => ({
  id: of.toString(16).padStart(64, "0"),
  name: `Wallet ${of}`,
  slug: `wallet-${of}`,
  homepage: `https://wallet${of}.example`,
  chains: ["eip155:1"],
  versions: ["1", "2"],
  sdks: ["sign_v1", "sign_v2"],
  app_type: "wallet",
  category: "Mobile Wallets",
  image_id: "7a33d7f1-3d12-4b5c-f3ee-5cd83cb1b500",
  image_url: {
    sm: "https://explorer-api.walletconnect.com/v3/logo/sm/7a33d7f1-3d12-4b5c-f3ee-5cd83cb1b500?projectId=abc",
    md: "https://explorer-api.walletconnect.com/v3/logo/md/7a33d7f1-3d12-4b5c-f3ee-5cd83cb1b500?projectId=abc",
    lg: "https://explorer-api.walletconnect.com/v3/logo/lg/7a33d7f1-3d12-4b5c-f3ee-5cd83cb1b500?projectId=abc",
  },
  app: { browser: null, ios: null, android: null, chrome: null },
  injected: null,
  rdns: null as string | null,
  mobile: { native: "", universal: `https://wallet${of}.example` } as unknown,
  desktop: { native: "", universal: null },
  updatedAt: "2021-07-30T17:48:12+00:00",
  ...more,
});

/** So many of them, whose ids are in the order of the list. */
const many = (count: number) => Arr.makeBy(count, (index) => listing(index + 1));

/** The page of a directory that has all of these. */
const pageOf = (all: ReadonlyArray<{ readonly id: string }>, page: number) => {
  const listings = all.slice(100 * (page - 1), 100 * page);
  return {
    listings: Object.fromEntries(listings.map((wallet) => [wallet.id, wallet])),
    count: listings.length,
    total: all.length,
  };
};

/** A server of this process: what it answers for each page, and what it was asked. */
const server = (answer: (page: number) => Effect.Effect<Response, "offline">) => {
  const asked: Array<string> = [];
  const client = HttpClient.make((request, url) => {
    asked.push(url.href);
    return answer(Number(url.searchParams.get("page"))).pipe(
      Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
      Effect.mapError(
        () => new HttpClientError({ reason: new TransportError({ request, cause: url.href }) }),
      ),
    );
  });
  return { asked, layer: Layer.succeed(HttpClient.HttpClient)(client) };
};

const having = (all: ReadonlyArray<{ readonly id: string }>) =>
  server((page) => Effect.succeed(Response.json(pageOf(all, page))));

/** What the directory of a site is on: a relay and a store, a project, and a server. */
const site = (
  { layer }: ReturnType<typeof server>,
  relay: Relay.Relay["Service"],
  kept: KeyValueStore.KeyValueStore,
  project = "abc",
) =>
  Layer.provideMerge(
    WalletConnect.onRelay({ metadata, chains }),
    Layer.mergeAll(
      layer,
      Layer.succeed(WalletConnect.Project)({ id: Redacted.make(project) }),
      Layer.succeed(Relay.Relay)(relay),
      Layer.succeed(KeyValueStore.KeyValueStore)(kept),
    ),
  );

/** A page of a site whose list ends with the directory. */
const page = (
  http: ReturnType<typeof server>,
  relay: Relay.Relay["Service"],
  kept: KeyValueStore.KeyValueStore,
  initial: Connection.State = { _tag: "Disconnected" },
  project?: string,
) =>
  Connection.layer({ initial }).pipe(
    Layer.provideMerge(
      Wallets.all([WalletConnect.apps([registry.rainbow]), WalletConnect.directory()]),
    ),
    Layer.provideMerge(site(http, relay, kept, project)),
  );

/** The same, on a relay and a store that nobody else has. */
const alone = (http: ReturnType<typeof server>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      return page(http, yield* memory, yield* store);
    }),
  );

/** The names of the list, but for the app that the site names itself. */
const names = Effect.map(Wallets.get, (all) =>
  all.map(({ name }) => name).filter((name) => name !== "Rainbow"),
);

const numbered = (from: number, to: number) => Arr.range(from, to).map((of) => `Wallet ${of}`);

const pagesOf = ({ asked }: ReturnType<typeof server>) =>
  asked.map((url) => Number(new URL(url).searchParams.get("page")));

const entry = (id: string) => Effect.map(Wallets.find(id), Option.getOrThrow);

/** The code that the list shows for a wallet, once there is one. */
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

/** What the phone approves with, as the wallet of this name. */
const as = (name: string) => ({
  namespaces: approving([1, 8453]),
  controller: { publicKey: "", metadata: { name, icons: [] } },
});

describe("WalletConnect.directory", () => {
  it.effect("asks for nothing until somebody wants all wallets, then for one page at a time", () =>
    Effect.gen(function* () {
      const http = having(many(250));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* names, []);
        yield* settled;
        assert.deepStrictEqual(http.asked, []);
        yield* Wallets.more;
        assert.deepStrictEqual(
          http.asked,
          [1, 2, 3].map(
            (page) =>
              `https://explorer-api.walletconnect.com/v3/wallets?projectId=abc&entries=100&page=${page}&chains=eip155%3A1`,
          ),
        );
        assert.deepStrictEqual(yield* names, numbered(1, 250));
        // they are all there: nothing is asked again
        yield* Wallets.more;
        assert.lengthOf(http.asked, 3);
      }).pipe(Effect.provide(alone(http)));
    }),
  );

  it.effect("says of each what a page can show", () =>
    Effect.gen(function* () {
      const http = having([
        listing(1, {
          name: " Zerion\n",
          homepage: "https://zerion.io/",
          image_id: "73f6f52f-7862-49e7-bb85-ba93ab72cc00",
          app: { ios: "https://apps.apple.com/app/id1456732565", android: "javascript:alert(1)" },
          rdns: "io.zerion.wallet",
          mobile: { native: "zerion://", universal: "https://wallet.zerion.io" },
        }),
        // its links are all it has: no picture, no site and no extension
        listing(2, {
          homepage: "",
          image_id: "../../?x=",
          rdns: "",
          mobile: { native: "two://" },
          sdks: undefined,
        }),
        // the name of something that every object has
        listing(3, { id: "constructor" }),
      ]);
      yield* Effect.gen(function* () {
        yield* Wallets.more;
        const [, first, second, third] = (yield* Wallets.get).map(Wallets.info);
        assert.deepStrictEqual(first, {
          id: "io.zerion.wallet",
          name: "Zerion",
          icon: "https://explorer-api.walletconnect.com/v3/logo/md/73f6f52f-7862-49e7-bb85-ba93ab72cc00?projectId=abc",
          kind: "phone",
          get: { ios: "https://apps.apple.com/app/id1456732565", site: "https://zerion.io/" },
        });
        assert.deepStrictEqual(second, {
          id: "2".padStart(64, "0"),
          name: "Wallet 2",
          kind: "phone",
        });
        assert.strictEqual(third?.id, "constructor");
      }).pipe(Effect.provide(alone(http)));
    }),
  );

  const useless = [
    ["no name", listing(2, { name: undefined })],
    ["a name that shows nothing", listing(2, { name: " \n" })],
    ["no link", listing(2, { mobile: { native: "", universal: null } })],
    ["no link at all", listing(2, { mobile: undefined })],
    ["a script for a link", listing(2, { mobile: { native: "javascript:alert(1)//://" } })],
    ["a page for a link", listing(2, { mobile: { universal: "data:text/html,://<script>" } })],
    [
      "a link that is not over https",
      listing(2, { mobile: { universal: "http://wallet.example" } }),
    ],
    ["codes of the first version alone", listing(2, { sdks: ["sign_v1"] })],
    ["an id that is no name for it", { ...listing(2), id: "a/b?c" }],
    ["an id as long as a page", { ...listing(2), id: "a".repeat(10_000) }],
    ["nothing", { id: "2" }],
  ] as const;
  it.effect.each(useless)("leaves out a wallet with %s, and has the others", ([, wallet]) =>
    Effect.gen(function* () {
      yield* Wallets.more;
      assert.deepStrictEqual(yield* names, ["Wallet 1", "Wallet 3"]);
    }).pipe(Effect.provide(alone(having([listing(1), wallet, listing(3)])))),
  );

  it.effect("reads a list with something in it that is no wallet", () =>
    Effect.gen(function* () {
      yield* Wallets.more;
      assert.deepStrictEqual(yield* names, ["Wallet 1"]);
    }).pipe(
      Effect.provide(
        alone(
          server(() =>
            Effect.succeed(Response.json({ listings: { a: null, b: "b", c: listing(1) } })),
          ),
        ),
      ),
    ),
  );

  /** The ids that the directory has for the apps of the registry, and what it says of their extension. */
  const known: ReadonlyArray<readonly [app: WalletConnect.App, id: string, rdns: string | null]> = [
    [
      registry.metaMask,
      "c57ca95b47569778a828d19178114f4db188b89b763c899ba0be274e97267d96",
      "io.metamask",
    ],
    [
      registry.rabby,
      "18388be9ac2d02726dbac9777c96efaac06d744b2f6d580fccdd4127a6d01fd1",
      "io.rabby",
    ],
    [
      registry.zerion,
      "ecc4036f814562b41a5268adc86270fba1365471402006302e70169465b7ac18",
      "io.zerion.wallet",
    ],
    [
      registry.rainbow,
      "1ae92b26df02f0abca6304df07debccd18262fdf5fe82daa81593582dac9a369",
      "me.rainbow",
    ],
    [
      registry.trust,
      "4622a2b2d6af1c9844944291e5e7351a6aa24cd7b23099efac1b2fd875da31a0",
      "com.trustwallet.app",
    ],
    [
      registry.okx,
      "971e689d0a5be527bac79629b4ee9b925e82208e5168b733496a09c0faed0709",
      "com.okex.wallet",
    ],
    [
      registry.okx,
      "5d9f1395b3a8e848684848dc4147cbd05c8d54bb737eac78fe103901fe6b01a1",
      "com.okex.wallet",
    ],
    [
      registry.binance,
      "8a0ee50d1f22f6651afcae7eb4253e52a3310b90af5daef78a8c4929a9bb99d4",
      "com.binance.wallet",
    ],
    [
      registry.bitget,
      "38f5d18bd8522c244bdd70cb4a68e0e718865155811c043f052fb9f1c51de662",
      "com.bitget.web3",
    ],
    [registry.uniswap, "c03dfee351b6fcc421b4494ea33b9d4b92a984f87aa76d1663bb28705e95034a", null],
    [registry.ledger, "19177a98252e07ddfc9af2083ba8e07ef627cb6103467ffebb3f8f4205fd7927", null],
    [registry.imToken, "ef333840daf915aafdc4a004525502d6d49d77bd9c65e0642dbaefb3c2893bef", null],
  ];
  it.effect("does not list an app of `@ethect/walletconnect/apps` a second time", () => {
    const { popular: _popular, ...apps } = registry;
    const http = having([
      ...known.map(([app, id, rdns]) => ({ ...listing(1), id, name: `${app.name} again`, rdns })),
      listing(2),
    ]);
    return Effect.gen(function* () {
      // each app of the registry is one of those
      assert.sameMembers(
        [...new Set(known.map(([{ id }]) => id))],
        Object.values(apps).map(({ id }) => id),
      );
      const all = Wallets.all([
        WalletConnect.apps(Object.values(apps)),
        WalletConnect.directory(),
      ]).pipe(Layer.provide(site(http, yield* memory, yield* store)));
      const listed = yield* Effect.andThen(Wallets.more, Wallets.get).pipe(Effect.provide(all));
      assert.deepStrictEqual(
        listed.map(({ name }) => name),
        [...Object.values(apps).map(({ name }) => name), "Wallet 2"],
      );
    });
  });

  const counted = [
    [
      "the total is that of the directory",
      (found: number) => ({ count: found, total: 200 }),
      [1, 2],
    ],
    ["the count is that of the directory", () => ({ count: 200 }), [1, 2]],
    ["both are those of the page", (found: number) => ({ count: found, total: found }), [1, 2, 3]],
    ["neither is there", () => ({}), [1, 2, 3]],
    ["they are no numbers", () => ({ count: "200", total: null }), [1, 2, 3]],
    ["the server counts more than it lists", () => ({ total: 900 }), [1, 2, 3]],
  ] as const;
  it.effect.each(counted)("finds the last page when %s", ([, count, pages]) => {
    const http = server((page) => {
      const { listings } = pageOf(many(200), page);
      return Effect.succeed(Response.json({ listings, ...count(Object.keys(listings).length) }));
    });
    return Effect.gen(function* () {
      yield* Wallets.more;
      assert.deepStrictEqual(yield* names, numbered(1, 200));
      assert.deepStrictEqual(pagesOf(http), [...pages]);
    }).pipe(Effect.provide(alone(http)));
  });

  it.effect("goes on after a page that has fewer than it was asked for", () => {
    // it left two out after it had cut its pages
    const http = server((page) => {
      const { listings, ...counts } = pageOf(many(250), page);
      const some = Object.entries(listings).slice(page === 1 ? 2 : 0);
      return Effect.succeed(
        Response.json({ ...counts, listings: Object.fromEntries(some), count: some.length }),
      );
    });
    return Effect.gen(function* () {
      yield* Wallets.more;
      assert.deepStrictEqual(yield* names, numbered(3, 250));
    }).pipe(Effect.provide(alone(http)));
  });

  it.effect("does not ask forever a server that always has one more page", () =>
    Effect.gen(function* () {
      const { listings } = pageOf(many(100), 1);
      for (const always of [{ listings }, { listings, total: 1_000_000 }]) {
        // it ends all the same, so that this test fails and does not hang
        const http = server((page) =>
          page > 60 ? Effect.fail("offline") : Effect.succeed(Response.json(always)),
        );
        yield* Wallets.more.pipe(Effect.provide(alone(http)));
        assert.lengthOf(http.asked, 50);
      }
    }),
  );

  it.effect("reads no more than so many wallets, however many are on a page", () => {
    const listings = Object.fromEntries(many(6_000).map((wallet) => [wallet.id, wallet]));
    const http = server(() => Effect.succeed(Response.json({ listings, total: 1_000_000 })));
    return Effect.gen(function* () {
      yield* Wallets.more;
      assert.deepStrictEqual(yield* names, numbered(1, 5_000));
      assert.lengthOf(http.asked, 1);
    }).pipe(Effect.provide(alone(http)));
  });

  it.effect("keeps the pages that came before a failure, and goes on from there", () => {
    let isOffline = true;
    const http = server((page) =>
      page === 2 && isOffline
        ? Effect.fail("offline")
        : Effect.succeed(Response.json(pageOf(many(250), page))),
    );
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* Effect.flip(Wallets.more)).reason, { _tag: "Unreachable" });
      assert.deepStrictEqual(yield* names, numbered(1, 100));
      isOffline = false;
      yield* Wallets.more;
      assert.deepStrictEqual(yield* names, numbered(1, 250));
      assert.deepStrictEqual(pagesOf(http), [1, 2, 2, 3]);
    }).pipe(Effect.provide(alone(http)));
  });

  it.effect("goes on where somebody stopped waiting, and loads once for two who wait", () => {
    const http = server((page) =>
      Effect.delay(Effect.succeed(Response.json(pageOf(many(250), page))), "1 second"),
    );
    return Effect.gen(function* () {
      const seen = yield* Queue.unbounded<number>();
      yield* Effect.forkScoped(
        Stream.runForEach(Wallets.changes, (all) => Queue.offer(seen, all.length)),
        { startImmediately: true },
      );
      const first = yield* Effect.forkChild(Wallets.more, { startImmediately: true });
      const second = yield* Effect.forkChild(Wallets.more, { startImmediately: true });
      yield* TestClock.adjust("1500 millis");
      assert.deepStrictEqual(yield* names, numbered(1, 100));
      yield* Fiber.interrupt(first);
      yield* TestClock.adjust("1 second");
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(second);
      assert.deepStrictEqual(yield* names, numbered(1, 250));
      // the second page twice: nobody waited for it any more
      assert.deepStrictEqual(pagesOf(http), [1, 2, 2, 3]);
      yield* settled;
      // Rainbow is there from the start, and the wallets of a page as soon as it came
      assert.deepStrictEqual(yield* Queue.takeAll(seen), [1, 101, 201, 251]);
    }).pipe(Effect.provide(alone(http)));
  });

  it.effect("has every wallet of a page, in whichever turn somebody stopped waiting for it", () =>
    Effect.gen(function* () {
      let isLoaded = false;
      for (let turns = 0; !isLoaded; turns++) {
        yield* Effect.gen(function* () {
          const loading = yield* Effect.forkChild(Wallets.more, { startImmediately: true });
          yield* Effect.repeat(Effect.yieldNow, { times: turns });
          isLoaded = loading.pollUnsafe() !== undefined;
          yield* Fiber.interrupt(loading);
          yield* Wallets.more;
          assert.deepStrictEqual(yield* names, numbered(1, 3));
        }).pipe(Effect.provide(alone(having(many(3)))));
      }
      // so that it stops in the midst of a page of three
    }).pipe(Effect.provideService(References.MaxOpsBeforeYield, 8)),
  );

  it.effect("makes a wallet once, when two add it at the same time", () =>
    Effect.gen(function* () {
      const { add, changes } = yield* List.make;
      const told = yield* Queue.unbounded<number>();
      yield* Effect.forkScoped(
        Stream.runForEach(changes, (wallets) => Queue.offer(told, wallets.length)),
      );
      yield* settled;
      // each time it gives way to the other one somewhere else
      for (let steps = 1; steps <= 10; steps++) {
        const app = { id: `one-${steps}`, name: "One", link: "https://one.example" };
        const those = [List.phone(app)];
        yield* Effect.all([add(those), add(those)], { concurrency: 2 }).pipe(
          Effect.provideService(References.MaxOpsBeforeYield, steps),
        );
      }
      yield* settled;
      assert.deepStrictEqual(yield* Queue.takeAll(told), Arr.range(0, 10));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.unwrap(
          Effect.gen(function* () {
            return site(having([]), yield* memory, yield* store);
          }),
        ),
      ),
    ),
  );

  const failures = [
    ["is offline", () => Effect.fail("offline" as const), "Unreachable", "did not answer"],
    [
      "refuses the project",
      () => Effect.succeed(new Response("Bad Request", { status: 400 })),
      "Unexpected",
      "HTTP status 400. The project id may be wrong",
    ],
    [
      "was asked too often",
      () => Effect.succeed(new Response("Too Many Requests", { status: 429 })),
      "Unexpected",
      "WalletConnect answered with HTTP status 429",
    ],
    [
      "is down",
      () => Effect.succeed(new Response("<html>", { status: 502 })),
      "Unexpected",
      "answered with HTTP status 502",
    ],
    [
      "answers with a page",
      () => Effect.succeed(new Response("<html>")),
      "Unexpected",
      "something else than a list",
    ],
    [
      "answers with another form",
      () => Effect.succeed(Response.json({ data: [listing(1)] })),
      "Unexpected",
      "something else than a list",
    ],
    [
      "answers with a list that is longer than 8 MiB",
      () => Effect.succeed(Response.json({ ...pageOf(many(1), 1), more: "a".repeat(2 ** 23) })),
      "Unexpected",
      "something else than a list",
    ],
    ["says nothing for 10 seconds", () => Effect.never, "Unreachable", "in 10 seconds"],
  ] as const;
  it.effect.each(failures)(
    "fails when the server %s, and says why",
    ([, answer, reason, message]) =>
      Effect.gen(function* () {
        const failing = yield* Effect.forkChild(Effect.flip(Wallets.more), {
          startImmediately: true,
        });
        yield* TestClock.adjust("10 seconds");
        const error = yield* Fiber.join(failing);
        assert.strictEqual(error.reason._tag, reason);
        assert.include(error.message, message);
        assert.deepStrictEqual(yield* names, []);
      }).pipe(Effect.provide(alone(server(answer)))),
  );

  it.effect("asks with the project of `WalletConnect.layer`", () =>
    Effect.gen(function* () {
      const http = having([listing(1)]);
      yield* Wallets.more.pipe(
        Effect.provide(
          WalletConnect.directory().pipe(
            Layer.provide(WalletConnect.layer({ projectId: "of the layer", metadata, chains })),
            Layer.provide([(yield* LiveRelay.make).layer, KeyValueStore.layerMemory, http.layer]),
          ),
        ),
      );
      assert.strictEqual(new URL(http.asked[0]!).searchParams.get("projectId"), "of the layer");
    }),
  );
});

describe("a wallet of the directory", () => {
  const one = "1".padStart(64, "0");
  const listed: Wallets.Info = {
    id: one,
    name: "Wallet 1",
    icon: "https://explorer-api.walletconnect.com/v3/logo/md/7a33d7f1-3d12-4b5c-f3ee-5cd83cb1b500?projectId=abc",
    kind: "phone",
    get: {
      ios: "https://apps.apple.com/app/id1",
      android: "https://play.google.com/store/apps/details?id=example.one",
      site: "https://wallet1.example",
    },
  };
  const { android, ios } = listed.get!;
  const three = [listing(1, { app: { android, ios } }), listing(2), listing(3)];

  it.effect("connects as any other, and the next page has it with nothing loaded", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      yield* Effect.gen(function* () {
        yield* Wallets.more;
        const connecting = yield* Effect.forkChild(Effect.flatMap(entry(one), Connection.connect));
        const { link, uri } = yield* code(one);
        assert.strictEqual(link, `https://wallet1.example/wc?uri=${encodeURIComponent(uri)}`);
        const phone = yield* (yield* scan(relay, uri)).approve(as("Wallet 1"));
        yield* Fiber.join(connecting);
        yield* Effect.orDie(phone.settled);
      }).pipe(Effect.provide(page(having(three), relay, kept)));

      const http = having(three);
      yield* Effect.gen(function* () {
        const now = yield* Connection.reconnect;
        assert.deepInclude(now, { _tag: "Connected", wallet: one });
        assert.deepStrictEqual(Wallets.info(yield* entry(one)), listed);
        assert.deepStrictEqual(yield* names, ["Wallet 1"]);
        assert.deepStrictEqual(http.asked, []);
        // it keeps its place, and is the same wallet still
        const before = yield* entry(one);
        yield* Wallets.more;
        assert.deepStrictEqual(yield* names, numbered(1, 3));
        assert.strictEqual(yield* entry(one), before);
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* WalletConnect.sessions, []);
      }).pipe(Effect.provide(page(http, relay, kept, { _tag: "Disconnected", asked: one })));
    }),
  );

  it.effect("is kept without the project, and its picture is asked for with the one of now", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const written = Effect.gen(function* () {
        const all = yield* Effect.forEach(yield* kept.keys, (key) => kept.get(key));
        return all.join();
      });
      const first = page(having(three), relay, kept, undefined, "the-first-project");
      yield* Effect.gen(function* () {
        yield* Wallets.more;
        const connecting = yield* Effect.forkChild(Effect.flatMap(entry(one), Connection.connect));
        const phone = yield* scan(relay, (yield* code(one)).uri);
        // its code is kept too
        assert.include(yield* written, "/logo/md/");
        assert.notInclude(yield* written, "the-first-project");
        yield* Effect.orDie((yield* phone.approve(as("Wallet 1"))).settled);
        yield* Fiber.join(connecting);
        assert.include(yield* written, "/logo/md/");
        assert.notInclude(yield* written, "the-first-project");
      }).pipe(Effect.provide(first));

      const next = page(having([]), relay, kept, undefined, "another-project");
      const { icon } = yield* entry(one).pipe(Effect.provide(next));
      assert.strictEqual(icon, listed.icon!.replace("abc", "another-project"));
    }),
  );

  const app: WalletConnect.App = {
    id: one,
    name: "Wallet 1",
    icon: listed.icon!,
    link: "https://wallet1.example",
    get: listed.get!,
  };

  it.effect("is there while its code of an earlier page is out, unless the person closed it", () =>
    Effect.gen(function* () {
      for (const isGivenUp of [false, true]) {
        const relay = yield* memory;
        const kept = yield* store;
        const scope = yield* Scope.make();
        const service = yield* Scope.provide(start(relay, kept), scope);
        const { approval, uri } = yield* service.connect({ app });
        const waiting = yield* Effect.forkChild(Effect.exit(approval), { startImmediately: true });
        const proposal = yield* scan(relay, uri);
        if (isGivenUp) yield* Fiber.interrupt(waiting);
        yield* Scope.close(scope, Exit.void);

        yield* Effect.gen(function* () {
          assert.deepStrictEqual(yield* names, isGivenUp ? [] : ["Wallet 1"]);
          if (isGivenUp) return;
          yield* proposal.approve(as("Wallet 1"));
          const now = yield* Connection.reconnect;
          assert.deepInclude(now, { _tag: "Connected", wallet: one });
        }).pipe(
          Effect.provide(page(having([]), relay, kept, { _tag: "Disconnected", asked: one })),
        );
      }
    }),
  );

  it.effect("has the name of the wallet that scanned its code, on the next page too", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const { approval, uri } = yield* (yield* start(relay, kept)).connect({ app });
      const phone = yield* (yield* scan(relay, uri)).approve(as("Another"));
      yield* approval;
      yield* Effect.orDie(phone.settled);
      // a page with no other source, which follows its list and never asks for it
      const listed = yield* Stream.runHead(Wallets.changes).pipe(
        Effect.provide(
          WalletConnect.directory().pipe(Layer.provide(site(having([]), relay, kept))),
        ),
      );
      assert.deepStrictEqual(
        Option.getOrThrow(listed).map(({ id, name }) => [id, name]),
        [[one, "Another"]],
      );
    }),
  );

  it.effect("is there when another tab connected it", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* names, []);
        const other = yield* start(relay, kept);
        const { approval, uri } = yield* other.connect({ app });
        const phone = yield* (yield* scan(relay, uri)).approve(as("Wallet 1"));
        yield* approval;
        yield* Effect.orDie(phone.settled);
        assert.deepStrictEqual(yield* names, ["Wallet 1"]);
        const provider = yield* (yield* entry(one)).provider;
        assert.deepStrictEqual(yield* requested(provider, { method: "eth_accounts" }), [alice]);
      }).pipe(Effect.provide(page(having([]), relay, kept)));
    }),
  );

  it.effect("keeps nobody waiting for a store that is slow", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const { approval, uri } = yield* (yield* start(relay, kept)).connect({ app });
      const phone = yield* (yield* scan(relay, uri)).approve(as("Wallet 1"));
      yield* approval;
      yield* Effect.orDie(phone.settled);
      const slow = {
        ...kept,
        get: (key: string) => Effect.delay(kept.get(key), "1 second"),
      } as KeyValueStore.KeyValueStore;
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* names, []);
        const later = yield* Effect.forkChild(
          Wallets.changes.pipe(
            Stream.filter((all) => all.some(({ id }) => id === one)),
            Stream.runHead,
          ),
          { startImmediately: true },
        );
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.join(later);
      }).pipe(Effect.provide(page(having([]), relay, slow)));
    }),
  );
});
