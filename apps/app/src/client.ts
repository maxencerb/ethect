import { Effect, Layer } from "effect";
import { HtmlHydrate } from "effect/ui/html";
import { App } from "./App.ts";
import { Wallet } from "./wallets.ts";

// What the server drew the page from. The browser takes it over from there.
const state = JSON.parse(document.getElementById("state")!.textContent!);
const props = HtmlHydrate.decodeProps(App, state);

// The page is a layer too, and so are the wallets under it: they start with it.
HtmlHydrate.hydrateEffect(App, props, document.getElementById("app")!, state).pipe(
  // Each part of the page answers once its services are there. Then `index.html` makes the last press
  // again that came before.
  Effect.tap((root) => root.adopted),
  Effect.tap(() => Effect.sync(() => dispatchEvent(new Event("hydrated")))),
  Layer.effectDiscard,
  Layer.provide(Wallet),
  Layer.launch,
  Effect.runFork,
);
