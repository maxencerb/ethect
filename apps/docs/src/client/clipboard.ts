/**
 * Copying to the clipboard, and the copy buttons of the site that say whether it worked.
 *
 * The browser may refuse the clipboard (no permission, no secure context, an automated
 * browser): `write` fails with a `ClipboardError` then, and a copy button shows "Copy failed".
 */
import { Data, Effect, Scope, Stream } from "effect";

import { events, flag, text } from "./dom.ts";

export class ClipboardError extends Data.TaggedError("ClipboardError")<{
  readonly cause: unknown;
}> {}

/** Writes `content` to the clipboard. */
export const write = (content: string): Effect.Effect<void, ClipboardError> =>
  Effect.tryPromise({
    try: () => navigator.clipboard.writeText(content),
    catch: (cause) => new ClipboardError({ cause }),
  });

/** How long a copy button says what happened. */
const shown = "1600 millis";

/**
 * Copies `content()` each time `button` is clicked, for as long as the Scope is open, and says
 * whether it worked in the button's `.copy-label` (with `data-copied` on the button) for a moment.
 * The button is shown first: without script it cannot copy, so the markup may hide it.
 *
 * A click while the message shows starts it again: the previous one is interrupted, and putting
 * the label back is its finalizer, so the label is also restored when the Scope closes.
 */
export const copyButton = (
  button: HTMLElement,
  content: () => string,
): Effect.Effect<void, never, Scope.Scope> => {
  const label = button.querySelector<HTMLElement>(".copy-label") ?? button;
  const idle = label.textContent;
  const show = (message: string | undefined) =>
    Effect.sync(() => {
      text(label, message ?? idle);
      flag(button, "data-copied", message !== undefined);
    });
  const copy = Effect.suspend(() => write(content())).pipe(
    Effect.match({ onSuccess: () => "Copied", onFailure: () => "Copy failed" }),
    Effect.flatMap((message) =>
      show(message).pipe(Effect.andThen(Effect.sleep(shown)), Effect.ensuring(show(undefined))),
    ),
  );
  return Effect.sync(() => flag(button, "hidden", false)).pipe(
    Effect.andThen(
      events(button, "click").pipe(
        Stream.switchMap(() => Stream.fromEffect(copy)),
        Stream.runDrain,
        Effect.forkScoped,
      ),
    ),
    Effect.asVoid,
  );
};
