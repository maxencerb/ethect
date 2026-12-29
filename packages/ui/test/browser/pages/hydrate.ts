/** Takes over the page that a server rendered: see `shop.ts`. */
import { Effect, Layer, ManagedRuntime } from "effect";
import { HtmlHydrate } from "effect/ui/html";
import { Connection } from "@ethect/core";
import { WalletUi } from "@ethect/ui";
import "@ethect/ui/styles.css";
import { App, start } from "./app.ts";
import { Shop } from "./shop.ts";

const Page = HtmlHydrate.hydrateEffect(
  Shop,
  { initial: Connection.fromCookie(document.cookie) },
  document.getElementById("app")!,
  JSON.parse(document.getElementById("state")!.textContent!),
).pipe(
  Effect.flatMap(({ adopted }) => adopted),
  Layer.effectDiscard,
);

start(
  ManagedRuntime.make(Page.pipe(Layer.provideMerge(WalletUi.layer()), Layer.provideMerge(App))),
);
