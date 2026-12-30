import { createServer } from "node:http";
import { NodeHttpServer } from "@effect/platform-node";
import { Context, Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { KeyValueStore } from "effect/persistence";
import { Socket } from "effect/socket";
import { Chain, Signer, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Popup } from "@ethect/core/coinbase";
import { Anvil } from "@ethect/core/rpc";
import { SafeApp } from "@ethect/core/safe";
import { TestCoinbase, TestSafe, TestSigner, TestWallet } from "@ethect/core/testing";
import { Relay } from "@ethect/walletconnect/relay";
import { Wallet } from "@ethect/walletconnect/wallet";
import * as Bytes from "./bytes.ts";
import { relay } from "./relay.ts";

/** The people behind the wallets that are not in the browser: a phone, a passkey, a Safe. */
export class StandIns extends Context.Service<
  StandIns,
  {
    /** The user of the phone says no to what a page asks from now on. */
    readonly refuse: Effect.Effect<void>;
    /** The phone scans a code. */
    readonly scan: Wallet.Wallet["Service"]["pair"];
    /** The pages the phone is connected to. */
    readonly sessions: Effect.Effect<ReadonlyArray<Wallet.Session>>;
    readonly coinbase: TestCoinbase.TestCoinbase;
    readonly safe: TestSafe.TestSafe;
    /** Where the relay is, through which the page and the phone speak. */
    readonly relay: string;
  }
>()("examples/StandIns") {}

const Asked = Schema.Struct({ method: Schema.String, params: Schema.optional(Schema.Unknown) });

/** `POST /scan`: the camera of the phone. The body is what the code says. */
const scan = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const { scan } = yield* StandIns;
  yield* scan(yield* request.text);
  return HttpServerResponse.empty();
}).pipe(
  Effect.catch(({ message }) => Effect.succeed(HttpServerResponse.text(message, { status: 400 }))),
);

/** `/popup`: what the window of `popup.html` hears and says, one connection for each window. */
const popup = Effect.gen(function* () {
  const { layer } = (yield* StandIns).coinbase;
  const socket = yield* (yield* HttpServerRequest.HttpServerRequest).upgrade;
  const { write } = yield* socket.writer;
  const pull = yield* Socket.readerString(socket);
  const { open } = Context.get(yield* Layer.build(layer), Popup.Popup);
  const url = new URL("http://localhost");
  const page = yield* open(url, (message) =>
    Effect.runFork(Effect.ignore(write(Bytes.write(message)))),
  );
  yield* Effect.flatMap(
    pull,
    Effect.forEach((text) => page.post(Bytes.read(text))),
  ).pipe(Effect.forever, Effect.ignore);
  return HttpServerResponse.empty();
}).pipe(Effect.scoped);

/** `POST /safe`: a question of the app in the frame of `safe.html`. */
const safe = Effect.gen(function* () {
  const { method, params } = yield* HttpServerRequest.schemaBodyJson(Asked);
  const { request } = yield* SafeApp.SafeApp;
  const data = yield* request(method, params, { timeout: "Infinity" });
  return HttpServerResponse.jsonUnsafe({ success: true, data });
}).pipe(
  Effect.catchReason("SafeAppError", "Refused", ({ answer }, { message }) =>
    Effect.succeed(HttpServerResponse.jsonUnsafe({ success: false, error: answer ?? message })),
  ),
  Effect.catch(({ message }) =>
    Effect.succeed(HttpServerResponse.jsonUnsafe({ success: false, error: message })),
  ),
);

const Routes = Layer.mergeAll(
  HttpRouter.add("GET", "/popup", popup),
  HttpRouter.add("POST", "/scan", scan),
  HttpRouter.add("POST", "/safe", safe),
);

/** `chain` has the URL of its node: the page reads there what Coinbase Wallet does not answer. */
const people = (chain: Chain.Chain, relay: string) =>
  Layer.effect(StandIns)(
    Effect.gen(function* () {
      const [, , , , erin, frank, grace] = TestSigner.accounts;
      let refuses = false;
      const phone = yield* TestWallet.make({
        accounts: [erin],
        permitted: true, // the app of the phone holds the account itself
        approve: () => !refuses,
      });
      // The app of the phone. It approves each page that shows it a code.
      yield* Wallet.unattended({ chains: [chain] }).pipe(
        Effect.provide(Signer.wallet(phone.provider)),
        Effect.forkScoped,
      );
      const { pair, sessions } = yield* Wallet.Wallet;
      const coinbase = yield* TestCoinbase.make({ accounts: [frank], chains: [chain] });
      const safe = yield* TestSafe.make({ owners: [grace] });
      yield* Anvil.setBalance(safe.address, 10n ** 19n);
      return {
        refuse: Effect.sync(() => void (refuses = true)),
        scan: pair,
        sessions: Effect.orDie(sessions),
        coinbase,
        safe,
        relay,
      };
    }),
  );

/**
 * The stand-ins over the node at `url`, on a port of their own: `HttpServer` says which. A relay lets
 * in who names it as it is known: `knownAs` is for a test that brings the page to it by itself.
 */
export const layer = (url: string, knownAs?: `ws://${string}`) => {
  const chain = Chain.make({ ...anvil, rpc: { http: [url] } });
  const node = chain.pipe(Transport.http(url));
  const Safe = Layer.unwrap(Effect.map(StandIns, ({ safe }) => safe.layer));
  const People = Effect.map(relay(knownAs === undefined ? {} : { url: knownAs }), (address) =>
    people(chain, address).pipe(
      Layer.provide(
        Wallet.onRelay({
          metadata: { name: "Test phone", description: "", url: "https://example.com", icons: [] },
        }),
      ),
      Layer.provide(Relay.webSocket(knownAs ?? address)),
      Layer.provide(
        Layer.succeed(Socket.WebSocketConstructor)(
          (to) => new WebSocket(to.replace(knownAs ?? address, address)),
        ),
      ),
    ),
  ).pipe(Layer.unwrap);
  return HttpRouter.serve(Routes, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(Safe),
    Layer.provideMerge(People),
    Layer.provide([KeyValueStore.layerMemory, Transport.layer(node)]),
    Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" })),
    Layer.provide(FetchHttpClient.layer),
  );
};

/** Where the stand-ins are. */
export const address = HttpServer.addressFormattedWith(Effect.succeed);
