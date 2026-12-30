import { Effect, Schema } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import { pictureOf } from "./icons.ts";

export const OrElse = Mount.make(
  "OrElse",
  { args: { instead: Schema.String } },
  (picture: HTMLImageElement, { instead }) =>
    Effect.callback<typeof Component.noop>(() => {
      const failed = () => {
        if (picture.getAttribute("src") !== instead) picture.src = instead;
      };
      picture.addEventListener("error", failed);
      // One that came in the HTML of a server may have failed before this ran.
      if (picture.complete && picture.naturalWidth === 0) failed();
      return Effect.sync(() => picture.removeEventListener("error", failed));
    }),
);

/**
 * View: a picture that is somebody else's, of a wallet, an account or a network. It is always an
 * `<img>`: what is in it can do nothing to the page. Where there is none, or where it does not load,
 * another one takes its place. The name beside it says what it is.
 */
export const Picture = <M>(
  h: Html.H<M>,
  {
    instead,
    loading,
    referrerpolicy,
    src = instead,
  }: {
    readonly src?: string | undefined;
    readonly instead: string;
    readonly loading?: "lazy" | undefined;
    /** For a server that somebody else chose: it is not told which page shows the picture. */
    readonly referrerpolicy?: "no-referrer";
  },
) =>
  h.img
    // Another account is another element: the picture of one never stands for the other.
    .key(instead)
    // These two come first: a browser may ask for the picture as soon as it has its `src`.
    .attrs({ loading, referrerpolicy, src, alt: "", decoding: "async" })
    .onMount(OrElse({ instead }));

export const noLogo = pictureOf("wallet");

/** View: the logo of a wallet. A `"lazy"` one is asked for when it is about to be seen. */
export const Logo = <M>(
  h: Html.H<M>,
  { icon }: { readonly icon?: string | undefined },
  loading?: "lazy",
) => Picture(h, { src: icon, instead: noLogo, loading }).class("ethect-logo");

/** View: the logo of the wallet that is asked. A ring turns around it until it answers. */
export const Asked = <M>(
  h: Html.H<M>,
  wallet: { readonly icon?: string | undefined },
  isAsked = true,
) =>
  h.div
    .key("asked")
    .class("ethect-wait")
    .attr("data-asked", isAsked ? "" : undefined)
    .children(Logo(h, wallet));
