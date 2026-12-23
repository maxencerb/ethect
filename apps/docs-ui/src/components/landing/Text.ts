/**
 * A line of the landing page's copy, with code between backticks: the code is set apart a little
 * more than in a guide (`text-code`, `styles/landing/landing.css`).
 */
import type { Html } from "effect/ui/html";

export const Text = <M>(h: Html.H<M>, text: string) =>
  text
    .split("`")
    .map((part, index) => (index % 2 === 1 ? h.code.class("text-code").children(part) : part));
