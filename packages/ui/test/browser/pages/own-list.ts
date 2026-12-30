/** An app made with effect/ui, with the drawn list as a part of its page: the one of the guide. */
import { Effect, Layer, ManagedRuntime } from "effect";
import { BrowserHost } from "effect/ui/html";
import { WalletUi } from "@ethect/ui";
import "@ethect/ui/styles.css";
import { App, start } from "./app.ts";
import { Welcome } from "./own/Welcome.ts";

const Mounted = Layer.effectDiscard(
  Effect.suspend(() => BrowserHost.mountEffect(Welcome, {}, document.getElementById("app")!)),
);

start(
  ManagedRuntime.make(Mounted.pipe(Layer.provideMerge(WalletUi.layer()), Layer.provideMerge(App))),
);
