import { Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WalletList, WalletUi } from "@ethect/ui";

const Message = UiSchema.TaggedEnum({
  Changed: { isConnected: Schema.Boolean },
});

export const Welcome = Html.component({
  name: "Welcome",
  model: Schema.Struct({ isConnected: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ isConnected: false }),
  update: { Changed: (_, { isConnected }) => ({ isConnected }) },
  subscriptions: () => [
    Subscription.make(
      "connection",
      Stream.map(WalletUi.changes, ({ connection }) =>
        Message.Changed({ isConnected: connection._tag === "Connected" }),
      ),
    ),
  ],
  view: (h, { isConnected }) =>
    h.main(
      h.h1("Welcome"),
      isConnected ? h.p("You are in.") : WalletList(h, { onEmit: () => undefined }),
    ),
});
