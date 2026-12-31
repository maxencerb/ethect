/**
 * Keeps the page still behind a panel in a browser that has no `scrollbar-gutter`: Safari before 18.2.
 * The dialog of `effect/ui` reads that style as it holds the page, and fails where there is none. It
 * leaves a page alone that is held already, as it is by this.
 */
import { Effect } from "effect";
import { Component, Mount } from "effect/ui";

/** Holds the page, and gives what lets it go. */
const hold = ({ body, documentElement: html }: Document): (() => void) => {
  // The element that the page scrolls with. A style on the other one would lose where the person is.
  const { style } = getComputedStyle(html).overflow === "visible" ? body : html;
  const had = ["overflow-x", "overflow-y"].map(
    (name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)] as const,
  );
  for (const [name] of had) style.setProperty(name, "hidden", "important");
  return () => {
    for (const one of had) style.setProperty(...one);
  };
};

// One panel may still go away as another one opens.
let held = 0;
let letGo = () => {};

/** For the element that has the dialog's own mount, before that one: they start in this order. */
export const Still = Mount.make("Still", { beforeCommit: true }, ({ ownerDocument }: Element) =>
  Effect.callback<Component.Noop>((done) => {
    if (CSS.supports("scrollbar-gutter", "stable")) return done(Effect.succeed(Component.noop));
    if (held++ === 0) letGo = hold(ownerDocument);
    return Effect.sync(() => {
      if (--held === 0) letGo();
    });
  }),
);
