import type { Html } from "effect/ui/html";
import type { Language } from "../text/language.ts";
import { Logo } from "./picture.ts";
import { rowsOf } from "./qr.ts";

/** A code is read as dark on white. It has these colours on a dark page too. */
const DARK = "#171529";
/** Around a code, so that a camera finds where it ends. */
const MARGIN = 4;

/** The three corners are drawn round, and each other module is a dot. */
const Matrix = <M>(h: Html.H<M>, text: string, alt: string) => {
  const rows = rowsOf(text) ?? [];
  const far = rows.length - 7;
  const isCorner = (x: number, y: number) => (x < 7 && (y < 7 || y >= far)) || (x >= far && y < 7);
  const dots = rows.flatMap((row, y) =>
    Array.from(row, (module, x) => (module === "1" && !isCorner(x, y) ? `M${x}.5 ${y}.5h.01` : "")),
  );
  const box = String(rows.length + 2 * MARGIN);
  const square = (x: number, y: number, size: number, round: number, fill: string) =>
    h.rect.attrs({
      x: String(x),
      y: String(y),
      width: String(size),
      height: String(size),
      rx: String(round),
      fill,
    });
  return h.svg
    .class("ethect-matrix")
    .attrs({ viewBox: `-4 -4 ${box} ${box}`, role: "img", "aria-label": alt })
    .children(
      h.path.attrs({ d: dots.join(""), stroke: DARK, "stroke-linecap": "round" }),
      [
        [0, 0],
        [far, 0],
        [0, far],
      ].flatMap(([x = 0, y = 0]) => [
        square(x, y, 7, 1.9, DARK),
        square(x + 1, y + 1, 5, 1.33, "#fff"),
        square(x + 2, y + 2, 3, 0.76, DARK),
      ]),
    );
};

/** View: the QR code of a text, with the logo of its wallet in the middle. With no text, its place. */
export const Code = <M>(
  h: Html.H<M>,
  language: Language,
  { icon, text }: { readonly text: string | undefined; readonly icon?: string | undefined },
) =>
  h.div
    .class("ethect-code")
    .children(
      text === undefined
        ? h.span(language["screen.preparing"])
        : [h.lazy(Matrix, text, language["qr.alt"]), Logo(h, { icon })],
    );
