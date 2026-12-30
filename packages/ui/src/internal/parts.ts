/** What the parts of the components are made with. */
import { type Component, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { title } from "./look/head.ts";
import { noLogo, OrElse } from "./look/picture.ts";
import type { ShownAccount } from "./look/shown.ts";
import { isInDialog, type Within } from "./panels.ts";

/** What a component can be drawn in. */
export const ROOTS = ["div", "section", "main", "aside", "article", "form", "span"] as const;

/** What each picture has: its name is said beside it, and its server is not told which page shows it. */
export const PICTURE = { alt: "", decoding: "async", referrerpolicy: "no-referrer" } as const;

/**
 * The words of a part, in the language of the app. They are there for a view that gives it no children: the
 * ones that it gives take their place.
 */
export const orSays =
  (words: string) =>
  <B extends { readonly content: unknown }>(node: B): B =>
    Array.isArray(node.content) && node.content.length > 0
      ? node
      : (node as B & { readonly children: (words: string) => B }).children(words);

/** A part that a view gets nothing of, for as long as there is no use for it. */
export const only = <Tag extends string, Args extends ReadonlyArray<any>, R>(
  isThere: boolean | ((...args: Args) => boolean),
  part: View.Part<Tag, Args, R>,
): View.OptionalPart<Tag, Args, R> =>
  View.wrapPart(
    part,
    <B extends View.PartTarget<Tag>>(
      element: B,
      ...args: Args
    ): ReturnType<B["attr"]> | undefined => {
      // one of another tag throws in every state
      const drawn = part(element, ...args);
      return (typeof isThere === "function" ? isThere(...args) : isThere) ? drawn : undefined;
    },
  );

type Parts<M> = Component.PartsHelper<M, unknown, Html.Elements>;

/** A button, with its words. */
export const press = <M>(p: Parts<M>, message: M, words: string, isReady = true) =>
  p.part("button", (b) =>
    b
      .attr("type", "button")
      .disabled(!isReady)
      .on("click", () => message)
      .forward(orSays(words)),
  );

/** The title of a panel. It takes the focus as a dialog opens on it, and each time the screen changes. */
export const titlePart = <M>(p: Parts<M> & Within, words: string) =>
  p.part(["h1", "h2", "h3"], (b) =>
    b
      .ref(title as never)
      .attrs({
        id: p.id("title"),
        tabindex: "-1",
        autofocus: isInDialog(p) ? "" : undefined,
      })
      .forward(orSays(words)),
  );

/** What a screen says under its title. A screen reader says it as it changes. */
export const textPart = <M>(
  p: Parts<M>,
  words: string | undefined,
  isThere = words !== undefined,
) =>
  only(
    isThere,
    p.part(["p", "div", "span"], (b) => b.attr("role", "status").forward(orSays(words ?? ""))),
  );

/**
 * The picture of the account, or the landscape that is drawn from its address. The server of a picture, which
 * the owner of a name chose, is not told which page shows it.
 */
export const avatarPart = <M>(p: Parts<M>, account: ShownAccount | undefined) =>
  p.part("img", (b) => {
    const { landscape: instead = noLogo, picture: src = instead } = account ?? {};
    return b.attrs({ ...PICTURE, src }).onMount(OrElse({ src, instead }));
  });
