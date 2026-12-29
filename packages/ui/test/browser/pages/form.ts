/** An app made with effect/ui. Its form comes with the account, and takes the focus. */
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html, HtmlCommand } from "effect/ui/html";
import { WalletButton, WalletUi } from "@ethect/ui";
import { App, start } from "./app.ts";

const Amount = Html.ref("Amount", "input");
const Message = UiSchema.TaggedEnum({ Connected: {}, Disconnected: {}, Ignored: {} });

const Form = Html.component({
  name: "Form",
  model: Schema.Struct({ isConnected: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ isConnected: false }),
  update: {
    Connected: ($) =>
      $.evolve({ isConnected: true }).run(HtmlCommand.focus(Amount, () => Message.Ignored())),
    Disconnected: ($) => $.evolve({ isConnected: false }),
    Ignored: ($) => $.model,
  },
  view: (h, { isConnected }) =>
    h.div(
      h.header(
        WalletButton(h, {
          onEmit: {
            Connected: () => Message.Connected(),
            Disconnected: () => Message.Disconnected(),
            SwitchedNetwork: () => Message.Ignored(),
          },
        }),
      ),
      h.main(isConnected && h.input.ref(Amount).attr("aria-label", "Amount")),
    ),
});

const Page = Layer.effectDiscard(
  Effect.suspend(() => BrowserHost.mountEffect(Form, {}, document.getElementById("app")!)),
);

start(
  ManagedRuntime.make(Page.pipe(Layer.provideMerge(WalletUi.layer()), Layer.provideMerge(App))),
);
