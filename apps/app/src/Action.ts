import { type Context, Effect, type Layer, Queue, Schema, Stream } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { Connection } from "@ethect/core";
import { WalletUi } from "@ethect/ui";
import { actions, Answer, Name, networkOf } from "./actions.ts";
import { Code } from "./Code.ts";
import { networks } from "./networks.ts";
import { Icon } from "./pictures.ts";
import type { Wallet } from "./wallets.ts";
import { inWords } from "./words.ts";

const Message = UiSchema.TaggedEnum({
  /** One of its buttons, by its place. */
  Pressed: { choice: Schema.Number },
  Heard: { answer: Answer },
});

/** Runs the program of an action, and says what it says. */
export class Run extends Command.Service<Run>()("app/Run", {
  args: { name: Name, choice: Schema.Number },
  success: Message,
  stream: true,
  mode: "switch", // another network is another wish
  // the button shows what the fee has left
  invalidates: ({ name }) => (name === "send" ? [WalletUi.GetBalance] : []),
}) {
  static readonly layer = this.toLayer(
    Effect.contextWith((services: Context.Context<Layer.Success<typeof Wallet>>) =>
      Effect.succeed(({ name, choice }) =>
        Stream.callback<typeof Message.Type>((heard) => {
          const say = (answer: Answer) =>
            Effect.asVoid(Queue.offer(heard, Message.Heard({ answer })));
          return actions[name]
            .run((words, link) => say({ words, isGood: null, link }), choice)
            .pipe(
              Effect.catch((error) =>
                Effect.map(Connection.get, ({ _tag }) => ({
                  words: inWords(error, _tag === "Connected"),
                  // They said no: that is an answer, and nothing went wrong.
                  isGood: error._tag === "SignerRejected" ? null : false,
                })),
              ),
              Effect.flatMap(say),
              Effect.andThen(Queue.end(heard)),
              Effect.provideContext(services),
            );
        }),
      ),
    ),
  );
}

/** One thing that a page does with a wallet: what it does, its buttons, what came of it, its code. */
export const Action = Html.component({
  name: "Action",
  props: Schema.Struct({
    name: Name,
    /** Where the wallet is. Left out, nobody is connected. */
    chainId: Schema.optional(Schema.Number),
  }),
  model: Schema.Struct({ choice: Schema.Number, answer: Schema.NullOr(Answer) }),
  message: Message,
})
  .make({
    init: () => ({ choice: 0, answer: null }),
    update: {
      Pressed: ($, { choice }) =>
        $.evolve({ choice, answer: null }).run(Run.make({ name: $.props.name, choice })),
      Heard: ($, { answer }) => $.evolve({ answer }),
    },
    view: (h, { choice, answer }) => {
      const { name, chainId } = h.props;
      const { title, about, quote, buttons, waiting, files } = actions[name];
      const isRunning = h.isRunning(Run);
      const asks = chainId === undefined ? "Connect a wallet first." : waiting;
      const { words, isGood, link, abilities }: Answer = answer ?? {
        words: isRunning ? asks : "",
        isGood: null,
      };
      return h.article.class("action").children(
        h.div.class("does").children(
          h.h3(title),
          h.p(about(networkOf(chainId))),
          quote !== undefined && h.blockquote(quote),
          h.div.class("buttons").children(
            buttons.map((label, index) =>
              Button(h, {
                // It keeps the focus while the wallet is asked.
                props: { disabled: isRunning && index === choice, focusableWhenDisabled: true },
                onPress: Message.Pressed({ choice: index }),
              })
                .key(label)
                .class("button")
                .attr(
                  "aria-current",
                  name === "move" && networks[index]?.id === chainId ? "true" : undefined,
                )
                .children(label),
            ),
          ),
          h.p
            .class("said", isGood === true && "good", isGood === false && "bad")
            .attr("role", "status")
            .children(
              words,
              link !== undefined &&
                h.a
                  .attrs({ href: link, target: "_blank", rel: "noreferrer" })
                  .children("See it in the explorer", Icon(h, "external", 14)),
            ),
          abilities !== undefined &&
            h.ul.class("abilities").children(
              abilities.map(({ network, steps, all }) =>
                h.li.key(network).children(
                  h.strong(network),
                  steps,
                  Object.entries(all).map(([name, said]) => h.code(h.b(name), " ", said)),
                ),
              ),
            ),
        ),
        Code(h, { props: { files } }),
      );
    },
  })
  .pipe(Component.provide(Run.layer));
