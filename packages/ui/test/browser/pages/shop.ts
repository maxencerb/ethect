/** An app made with effect/ui, which a server renders: a header, and its button. */
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Connection } from "@ethect/core";
import { WalletButton } from "@ethect/ui";

export const Shop = Html.component({
  name: "Shop",
  props: Schema.Struct({ initial: Connection.State }),
  model: Schema.Struct({ greeting: Schema.String }),
  message: UiSchema.TaggedEnum({
    Connected: { account: Schema.String },
    Disconnected: {},
    SwitchedNetwork: {},
  }),
}).make({
  init: () => ({ greeting: "Hello" }),
  update: {
    Connected: ($, { account }) => $.evolve({ greeting: `Hello ${account.slice(0, 6)}` }),
    Disconnected: ($) => $.evolve({ greeting: "Bye" }),
    SwitchedNetwork: ($) => $.model,
  },
  view: (h, { greeting }) =>
    h.div(
      h.header(
        h.h1("Orchard"),
        WalletButton(h, {
          props: { initial: h.props.initial, networkButton: "icon" },
          onEmit: {
            Connected: ({ accounts }) => ({ _tag: "Connected", account: accounts[0] }),
            Disconnected: () => ({ _tag: "Disconnected" }),
            SwitchedNetwork: () => ({ _tag: "SwitchedNetwork" }),
          },
        }),
      ),
      h.p(greeting),
    ),
});
