/**
 * What the components have the page do. An `update` gives it as data, and a test reads it there: the
 * service and the browser are reached here alone.
 */
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { Command } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { title } from "./look/head.ts";
import type { Placed } from "./props.ts";
import { WalletUi } from "./service.ts";

/** Asks a wallet to connect. */
export class Pick extends Command.Service<Pick>()("@ethect/ui/Pick", {
  args: { wallet: Schema.String },
}) {}

/** Asks the wallet to go to a network. */
export class Move extends Command.Service<Move>()("@ethect/ui/Move", {
  args: { chainId: Schema.Number },
}) {}

/** Has the service do one of the things that it does with nothing more to say. */
export class Tell extends Command.Service<Tell>()("@ethect/ui/Tell", {
  args: {
    what: Schema.Literals([
      "disconnect",
      "dismiss",
      "handOver",
      "leave",
      "loadMore",
      "openApp",
      "openWallet",
      "remind",
      "settle",
    ]),
  },
}) {}

/** For a page that has no clipboard: one with no https, or in a frame. Says whether it did. */
const copyAsBefore = (text: string) =>
  Effect.suspend(() => {
    let isCopied = false;
    const write = (event: ClipboardEvent) => {
      event.clipboardData?.setData("text/plain", text);
      event.preventDefault();
      event.stopImmediatePropagation();
      isCopied = true;
    };
    document.addEventListener("copy", write, { capture: true });
    // the event is what writes: some browsers answer that they copied, and call nobody
    return Effect.try(() => document.execCommand("copy")).pipe(
      // one that has it no more
      Effect.ignore,
      Effect.map(() => isCopied),
      Effect.ensuring(
        Effect.sync(() => document.removeEventListener("copy", write, { capture: true })),
      ),
    );
  });

const copied = (text: string) =>
  Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
    Effect.as(true),
    Effect.catch(() => copyAsBefore(text)),
  );

/** Copies a text, in the press that asks for it. Says whether it did. */
export const Copy = Command.make("Copy", { args: { text: Schema.String } }, ({ text }) =>
  copied(text),
);

/** The same with the code that the wallet is asked with. */
export class CopyCode extends Command.Service<CopyCode>()("@ethect/ui/CopyCode", {
  success: Schema.Boolean,
}) {}

/**
 * Layer: the Commands of the components, over a `WalletUi`. The other layers have it: this one is for a
 * test that gives a `WalletUi` of its own to a headless component.
 */
export const commands = Layer.mergeAll(
  Pick.toLayer(
    WalletUi.useSync(
      (ui) =>
        ({ wallet }) =>
          ui.pick(wallet),
    ),
  ),
  Move.toLayer(
    WalletUi.useSync(
      (ui) =>
        ({ chainId }) =>
          ui.move(chainId),
    ),
  ),
  Tell.toLayer(
    WalletUi.useSync(
      (ui) =>
        ({ what }) =>
          ui[what],
    ),
  ),
  CopyCode.toLayer(
    WalletUi.useSync(
      (ui) => () =>
        Effect.flatMap(Stream.runHead(ui.code), (first) => {
          const code = Option.getOrNull(first);
          return code === null ? Effect.succeed(false) : copied(Redacted.value(code.uri));
        }),
    ),
  ),
);

/**
 * Gives the focus to the title, once it is drawn: a screen reader says what is there now. Each panel
 * does it for its own title.
 */
export const focusTitle = Command.asNoop(HtmlCommand.Focus.make({ ref: title }));

/** The same as a panel comes in a dialog, which may have been open with another one. */
export const focusIn = ({ titleId }: Placed) => (titleId === undefined ? [] : [focusTitle]);
