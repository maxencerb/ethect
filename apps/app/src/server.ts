import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HtmlServer } from "effect/ui/html";
import { document } from "virtual:effect/ui/document";
import { Connection, Wallets } from "@ethect/core";
import { WalletUi } from "@ethect/ui";
import { App } from "./App.ts";
import { Look, plain } from "./look.ts";
import { networks, Nodes } from "./networks.ts";
import { verify } from "./programs/verify.ts";

const DEV = import.meta.env.DEV;

/** Where the page asks: the nodes of its networks, the relay of the phones, the list of wallets. */
const asked = DEV
  ? ["ws:", "http://127.0.0.1:*"]
  : [
      ...networks.flatMap(({ rpc }) => rpc.http),
      "wss://relay.walletconnect.org",
      "https://explorer-api.walletconnect.com",
    ];

/**
 * What the page may load, and who may show it in a frame. `nonce` is for what is written in the page:
 * the script of its head, and the style of the look.
 */
const policy = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "font-src 'self'",
    "img-src 'self' data: https:", // the icons of the wallets
    `connect-src 'self' ${asked.join(" ")}`,
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${DEV ? "'self'" : "https://app.safe.global"}`,
  ].join("; ");

const Cookies = Schema.Struct({ look: Schema.fromJsonString(Look) });

/** The page, drawn from two cookies: the wallet of the last visit, and the look of the button. */
const page = Effect.gen(function* () {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const { look } = yield* HttpServerRequest.schemaCookies(Cookies).pipe(
    Effect.orElseSucceed(() => ({ look: plain })), // none, or one that somebody changed
  );
  const nonce = crypto.randomUUID();
  const connection = Connection.fromCookie(headers["cookie"]);
  const rendered = yield* HtmlServer.renderToHtml(
    App,
    { connection, look },
    { includeProps: true, nonce },
  );
  return HttpServerResponse.html(document(rendered)).pipe(
    HttpServerResponse.setHeaders({
      "content-security-policy": policy(nonce),
      "cross-origin-opener-policy": "same-origin-allow-popups", // the passkey answers from its popup
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-cache",
    }),
  );
});

/** What the components are drawn with. The wallets are all in the browser. */
const Drawn = WalletUi.layer().pipe(
  Layer.provideMerge(Connection.page({ wallets: Wallets.of([]) })),
  Layer.provideMerge(Nodes),
  Layer.provideMerge(FetchHttpClient.layer),
);

// Built for each request: in a Worker, one request cannot use what another one opened.
export default Layer.mergeAll(
  HttpRouter.add("GET", "/", page.pipe(Effect.provide(Drawn))),
  HttpRouter.add(
    "POST",
    "/verify",
    verify.pipe(Effect.provide(Nodes), Effect.provide(FetchHttpClient.layer)),
  ),
);

/** Nothing is drawn at the build: each page is of its visitor. */
export const prerender: ReadonlyArray<string> = [];
