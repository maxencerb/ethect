/**
 * The keys of a pairing and of its session, the seed of the identity at the relay, a secret URL and
 * the id of a project are in no log, no failure and no span, whatever is done.
 */
import { assert, describe, it } from "@effect/vitest";
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Redacted,
  References,
  Stream,
  Tracer,
} from "effect";
import * as HttpClient from "effect/http/HttpClient";
import { HttpClientError, TransportError } from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { inspect } from "node:util";
import * as Signer from "@ethect/core/Signer";
import * as Tx from "@ethect/core/Tx";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../src/index.ts";
import { Relay } from "../src/relay.ts";
import { Wallet } from "../src/wallet.ts";
import { chains, start, store } from "./harness/app.ts";
import { memory, requested } from "./harness/ask.ts";
import * as Dapp from "./harness/dapp.ts";
import * as LiveRelay from "./harness/liveRelay.ts";
import * as Phone from "./harness/phone.ts";
import { scripted } from "./harness/signing.ts";
import { approving, scan } from "./harness/wallet.ts";

/** Everything a program says of itself: what it logs, at every level, and its spans. */
const watching = () => {
  const said: Array<string> = [];
  const spans: Array<Tracer.Span> = [];
  const note = (value: unknown) => {
    said.push(inspect(value, { depth: 20, showHidden: true }));
    try {
      said.push(JSON.stringify(value) ?? "");
    } catch {
      // what cannot be written as JSON was inspected
    }
  };
  const logger = Logger.make(({ cause, fiber, message }) => {
    note(message);
    note(cause);
    note(fiber.getRef(References.CurrentLogAnnotations));
  });
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      note(options.name);
      spans.push(span);
      return span;
    },
  });
  return {
    said,
    spans,
    note,
    layer: Layer.mergeAll(
      Logger.layer([logger]),
      Layer.succeed(References.MinimumLogLevel)("Trace"),
      Layer.succeed(Tracer.Tracer)(tracer),
    ),
  };
};

/** Checks that a text holds none of the secrets, in hex or as the bytes they are. */
const hidden = (everything: string, secrets: ReadonlyArray<string>) => {
  for (const secret of secrets) {
    assert.notInclude(everything, secret);
    const bytes = [...Buffer.from(secret, "hex")];
    if (bytes.length === 32) {
      assert.notInclude(everything, bytes.slice(0, 8).join(","));
      assert.notInclude(everything, bytes.slice(0, 8).join(", "));
    }
  }
};

describe("secrets", () => {
  it.effect("are in nothing a program says of itself", () =>
    Effect.gen(function* () {
      const { layer, note, said, spans } = watching();
      const live = yield* LiveRelay.make;
      const own = yield* store;
      const theirs = yield* store;
      const relayOf = (kept: KeyValueStore.KeyValueStore) =>
        Effect.map(
          Layer.build(
            Relay.webSocket(Redacted.make("wss://marker.example.com/?key=marker"), {
              projectId: "marker",
            }).pipe(Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)])),
          ),
          (context) => Effect.runSync(Effect.provide(Relay.Relay, context)),
        );
      const secrets: Array<string> = ["marker"];

      yield* Effect.gen(function* () {
        const relay = yield* relayOf(own);
        const service = yield* start(relay, own);
        const { approval, uri } = yield* service.connect();
        secrets.push(/symKey=(\w+)/.exec(uri)![1]!);
        const phone = yield* relayOf(theirs);
        const wallet = yield* (yield* scan(phone, uri)).approve({
          namespaces: approving([1]),
        });
        const session = yield* approval;
        note(session);
        note(yield* session.get);

        for (const outcome of ["refuse", "succeed"] as const) {
          const asking = yield* Effect.forkChild(
            Effect.exit(requested(session, { method: "personal_sign", params: [] })),
          );
          const asked = yield* wallet.next;
          yield* outcome === "refuse" ? asked.refuse(5000, "No") : asked.succeed("0x");
          note(yield* Fiber.join(asking));
        }

        // what is kept has the keys, which is how this test knows them
        for (const name of yield* Effect.orDie(own.keys)) {
          const text = (yield* Effect.orDie(own.get(name)))!;
          const key: unknown = name.startsWith("walletconnect/relay") ? text : JSON.parse(text).key;
          assert.match(String(key), /^[0-9a-f]{64}$/);
          secrets.push(String(key));
        }
        assert.strictEqual(secrets.length, 4);

        // a socket that is lost, a relay that refuses, and a call that fails for it
        live.drop();
        live.refusal = "Project not found";
        yield* TestClock.adjust("1 second");
        note(yield* Effect.exit(requested(session, { method: "personal_sign", params: [] })));
        note(yield* Effect.exit(service.connect()));
        live.refusal = undefined;
        live.unreachable = true;
        const failing = yield* Effect.forkChild(Effect.exit(service.connect()));
        yield* Effect.yieldNow;
        yield* TestClock.adjust("6 minutes");
        note(yield* Fiber.join(failing));
        yield* session.disconnect.pipe(Effect.forkChild);
        yield* Effect.yieldNow;
        yield* TestClock.adjust("5 seconds");
        note(session);
      }).pipe(Effect.withSpan("app"), Effect.provide(layer));

      // a driver whose own failure holds what it was given to write
      const written: Array<string> = [];
      const leaking: KeyValueStore.KeyValueStore = {
        ...(yield* store),
        set: (name, value) =>
          Effect.suspend(() => {
            written.push(String(value));
            const cause = new Error(`INSERT INTO kept VALUES ('${name}', '${String(value)}')`);
            const method = "set";
            return Effect.fail(
              new KeyValueStore.KeyValueStoreError({ method, message: "no", cause }),
            );
          }),
      };
      yield* Effect.gen(function* () {
        const relay = yield* memory;
        const service = yield* start(relay, leaking);
        const { approval, uri } = yield* service.connect();
        yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
        note(yield* Effect.exit(approval));
        const failing = yield* start(yield* relayOf(leaking), leaking);
        note(yield* Effect.exit(failing.connect()));
        // an app goes on without its store, and a wallet says that it failed
        const wallet = yield* Phone.open(relay, leaking);
        yield* wallet.pair((yield* Dapp.show(relay)).uri);
        const { approve } = yield* Phone.next(wallet.proposals);
        const exit = yield* Effect.exit(approve({ chains, accounts: [Phone.alice] }));
        assert.isTrue(Exit.isFailure(exit));
        note(exit);
      }).pipe(Effect.provide(layer));
      for (const text of written) {
        // the identity, or the keys of a record: its topic is public
        const [, only] = /^([0-9a-f]{64})$/.exec(text) ?? [];
        const keys = [...text.matchAll(/"(?:key|secret)":"([0-9a-f]{64})"/g)].map(
          ([, key]) => key!,
        );
        secrets.push(...(only === undefined ? keys : [only]));
      }
      assert.isAbove(secrets.length, 7);

      for (const span of spans) note(span);
      assert.isNotEmpty(spans);
      const everything = said.join("\n");
      assert.include(everything, "wc_sessionRequest");
      assert.include(everything, "cannot be reached");
      hidden(everything, secrets);
    }),
  );

  it.effect("are in nothing a program says of a relay that repeats what it was asked with", () =>
    Effect.gen(function* () {
      const { layer, note, said, spans } = watching();
      const live = yield* LiveRelay.make;
      const url = `wss://marker-in-host.example.com/v1/${encodeURIComponent("marker/in the path")}`;
      const options = { projectId: "marker-of-the-project" };
      const kept = yield* store;
      /** What a relay is given, whole and each part alone. */
      const known = ({ hostname, href, pathname, searchParams }: URL) => [
        href,
        pathname,
        ...hostname.split("."),
        ...[...searchParams.values()].flatMap((value) => [value, encodeURIComponent(value)]),
        "marker/in the path",
      ];
      const seen = new Set<string>();
      yield* Effect.gen(function* () {
        const relay = Context.get(
          yield* Layer.build(
            Relay.webSocket(Redacted.make(`${url}?key=marker%2Fin+the+query`), options).pipe(
              Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
            ),
          ),
          Relay.Relay,
        );
        const message = { topic: "0a".repeat(32), message: "sealed", tag: 1108, ttl: 300 };
        const publish = Effect.forkChild(Effect.exit(relay.publish(message)));
        const failed = Effect.fnUntraced(function* (words: string) {
          const publishing = yield* publish;
          yield* TestClock.adjust("6 minutes");
          const exit = yield* Fiber.join(publishing);
          assert.include(JSON.stringify(exit), words);
          note(exit);
          note(yield* Stream.runHead(relay.changes));
        });
        yield* relay.publish(message);
        for (const text of known(live.dialed[0]!)) {
          for (const why of ["Duplicate", "PayloadSizeLimitExceeded"]) {
            const error = { code: -32000, message: `${why} at ${text}`, data: { [text]: text } };
            live.saying.set("irn_publish", { error });
            yield* failed(why === "Duplicate" ? "refused irn_publish" : "too long");
          }
        }
        live.saying.clear();
        // and in the reason it closes the socket for
        for (const why of ["Project", "JWT"]) {
          live.refusal = (dialed) => `${why}: ${known(dialed).join(" | ")}`;
          live.drop();
          yield* TestClock.adjust("6 minutes");
          yield* failed(why === "JWT" ? "refused the token" : "refused the project id");
        }
        for (const dialed of live.dialed) seen.add(dialed.searchParams.get("auth")!);
      }).pipe(Effect.scoped, Effect.withSpan("app"), Effect.provide(layer));
      for (const span of spans) note(span);
      const everything = said.join("\n");
      assert.isNotEmpty(seen);
      hidden(everything, ["marker", ...seen, ...[...seen].map((token) => token.split(".")[2]!)]);
    }),
  );

  it.effect("are in nothing a wallet says of itself, nor what it tells an app of its node", () =>
    Effect.gen(function* () {
      const { layer, note, said, spans } = watching();
      const live = yield* LiveRelay.make;
      const own = yield* store;
      const theirs = yield* store;
      const secrets: Array<string> = ["marker"];
      const relayOf = (kept: KeyValueStore.KeyValueStore) =>
        Effect.map(
          Layer.build(
            Relay.webSocket("wss://relay.example.com").pipe(
              Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(kept)]),
            ),
          ),
          (context) => Effect.runSync(Effect.provide(Relay.Relay, context)),
        );
      yield* Effect.gen(function* () {
        const wallet = yield* Phone.open(yield* relayOf(own), own);
        const { settle, uri } = yield* Dapp.show(yield* relayOf(theirs));
        secrets.push(/symKey=(\w+)/.exec(uri)![1]!);
        note(yield* Effect.exit(wallet.pair(uri.replace(/.$/, "z"))));
        yield* wallet.pair(uri);
        const proposal = yield* Phone.next(wallet.proposals);
        note(proposal);
        const settling = yield* Effect.forkChild(settle());
        note(yield* proposal.approve({ chains, accounts: [Phone.alice] }));
        const app = yield* Fiber.join(settling);

        // a node whose URL holds a key, and that does not answer
        const { layer: signer } = scripted({
          submit: () =>
            Effect.fail(
              new Tx.Lost({
                reason: { _tag: "Unanswered" },
                receipts: [],
                cause: new Signer.Error({
                  reason: { _tag: "Disconnected" },
                  message: "https://rpc.example.com/v2/marker did not answer",
                }),
              }),
            ),
        });
        const asking = yield* app.ask("eth_sendTransaction", [{ to: Phone.bob }]);
        const request = yield* Phone.next(wallet.requests);
        note(request);
        yield* Wallet.answer(request).pipe(
          Effect.provide(signer),
          Effect.provideService(Wallet.Wallet, wallet),
        );
        note(yield* Effect.exit(asking));

        for (const name of yield* Effect.orDie(own.keys)) {
          const text = (yield* Effect.orDie(own.get(name)))!;
          const key: unknown = name.startsWith("walletconnect/relay") ? text : JSON.parse(text).key;
          if (typeof key === "string") secrets.push(key);
        }
        live.unreachable = true;
        live.drop();
        const failing = yield* Effect.forkChild(Effect.exit(request.session.extend));
        yield* Effect.yieldNow;
        yield* TestClock.adjust("6 minutes");
        note(yield* Fiber.join(failing));
      }).pipe(Effect.withSpan("wallet"), Effect.provide(layer));

      for (const span of spans) note(span);
      const everything = said.join("\n");
      // the marker, the code, the identity and the session
      assert.lengthOf(secrets, 4);
      assert.include(everything, "wc_sessionRequest");
      assert.include(everything, "It may have been sent");
      hidden(everything, secrets);
    }),
  );

  const answers = [
    ["is offline", () => undefined, "did not answer"],
    ["refuses", (url: string) => new Response(url, { status: 400 }), "refused to answer"],
    ["answers with a page", (url: string) => new Response(`<a href="${url}">`), "something else"],
    ["answers with another list", (url: string) => Response.json({ url }), "something else"],
  ] as const;
  it.effect.each(answers)(
    "are in nothing the directory of wallets says when its server %s",
    ([, answer, message]) =>
      Effect.gen(function* () {
        const { layer, note, said, spans } = watching();
        const client = HttpClient.make((request, { href }) => {
          const response = answer(href);
          return response === undefined
            ? Effect.fail(
                new HttpClientError({ reason: new TransportError({ request, cause: href }) }),
              )
            : Effect.succeed(HttpClientResponse.fromWeb(request, response));
        });
        const service = yield* start(yield* memory, yield* store);
        yield* Effect.gen(function* () {
          note(yield* WalletConnect.Project);
          const exit = yield* Effect.exit(Wallets.more);
          note(exit);
          yield* Effect.logError("The wallets did not load", exit);
        }).pipe(
          Effect.withSpan("all wallets"),
          Effect.provide(WalletConnect.directory()),
          Effect.provideService(HttpClient.HttpClient, client),
          Effect.provideService(WalletConnect.Project, { id: Redacted.make("marker") }),
          Effect.provideService(WalletConnect.WalletConnect, service),
          Effect.provide(layer),
        );
        for (const span of spans) note(span);
        const everything = said.join("\n");
        assert.include(everything, "all wallets");
        assert.include(everything, message);
        hidden(everything, ["marker"]);
      }),
  );
});
