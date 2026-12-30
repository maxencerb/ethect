/** An app made with effect/ui, with a wallet button of its own: the one of the guide. */
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { BrowserHost, Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";
import { App, start } from "./app.ts";
import { MyWallet } from "./own/MyWallet.ts";
import { Waiting } from "./own/Waiting.ts";
import "./own/my-wallet.css";

const Page = Html.component({ name: "Page", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: () => null,
  view: (h) => h.main(h.h1("Orchard"), MyWallet(h), Waiting(h)),
});

const Mounted = Layer.effectDiscard(
  Effect.suspend(() => BrowserHost.mountEffect(Page, {}, document.getElementById("app")!)),
);

const Ui = Headless.layer({
  profile: (address) => Effect.succeed({ picture: `https://pictures.test/${address}` }),
});

start(ManagedRuntime.make(Mounted.pipe(Layer.provideMerge(Ui), Layer.provideMerge(App))));
