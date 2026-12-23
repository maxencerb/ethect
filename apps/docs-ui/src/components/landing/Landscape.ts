/**
 * The hero's backdrop: pixel ridges with pines, stars, clouds, a meteor and fireflies. It is
 * drawn from a seeded random, so the server and the browser draw the same one.
 *
 * Styles: `styles/landing/landscape.css`.
 */
import type { Html } from "effect/ui/html";

const WIDTH = 414;
const HEIGHT = 220;

const pixel = (left: number, top: number) => `M${left} ${top}h1v1h-1Z`;

/** A skyline of `levels`, one per column, closed at `base`. */
const ridge = (levels: ReadonlyArray<number>, base: number) => {
  let path = `M0 ${base}V${levels[0]}`;
  for (let column = 1; column < levels.length; column++) {
    const change = levels[column]! - levels[column - 1]!;
    if (change) path += `H${column}v${change}`;
  }
  return `${path}H${levels.length}V${base}Z`;
};

interface Layer {
  readonly path: string;
  readonly pines: ReadonlyArray<{ left: number; top: number; size: number }>;
  readonly lights: string;
  readonly stones: string;
}

/** The scene, drawn once: the same numbers come out of the seed every time. */
const draw = () => {
  let seed = 53;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 85 }, (_, index) => {
    const left = Math.floor(random() * WIDTH);
    const top = Math.floor(random() * HEIGHT * 0.86);
    return index % 9 === 0
      ? `M${left - 1} ${top}h3v1h-3ZM${left} ${top - 1}h1v3h-1Z`
      : pixel(left, top);
  });
  const cloud = ridge(
    Array.from(
      { length: 33 },
      (_, column) =>
        -Math.max(
          0,
          8 - Math.abs(column - 13),
          5 - Math.abs(column - 22),
          3 - Math.abs(column - 5),
        ),
    ),
    1,
  );
  const layers = Array.from({ length: 7 }, (_, depth): Layer => {
    let drift = 0;
    let lights = "";
    let stones = "";
    const pines: Array<{ left: number; top: number; size: number }> = [];
    const levels = Array.from({ length: WIDTH }, (_, column) => {
      const progress = column / WIDTH;
      drift = drift * 0.93 + (random() - 0.5) * 1.6;
      const slope =
        0.72 +
        depth * 0.049 +
        0.055 * Math.sin(13 * progress + depth * 0.8) +
        0.035 * Math.cos(23 * progress + depth) -
        progress ** 6 * 0.17;
      const top = Math.floor(HEIGHT * slope + drift);
      if (depth >= 2 && random() < 0.061) {
        const size = 5 + random() * (depth * 3 + progress ** 8 * 28);
        pines.push({ left: column, top: top + 3, size: Math.round(size) });
      }
      if (depth > 4 && random() < 0.08) {
        stones += `M${column} ${top + 1}h2v1h-2Z`;
        if (random() < 0.4) lights += pixel(column, top - 1);
      }
      return Math.min(top, HEIGHT);
    });
    return { path: ridge(levels, HEIGHT), pines, lights, stones };
  });
  return { stars, cloud, layers };
};

const { stars, cloud, layers } = draw();

const clouds = [
  "translate(177 40) scale(1.3)",
  "translate(373 53) scale(1.8)",
  "translate(143 134) scale(.9)",
  "translate(246 18) scale(.7)",
];

const fireflies = [
  [198, 208],
  [224, 194],
  [263, 205],
  [305, 186],
  [334, 205],
  [356, 194],
  [372, 179],
  [394, 170],
  [405, 159],
] as const;

const frame = {
  viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
  preserveAspectRatio: "none",
  "shape-rendering": "crispEdges",
} as const;

export const Landscape = <M>(h: Html.H<M>) =>
  h.div
    .class("landscape")
    .attr("aria-hidden", "true")
    .children(
      h.svg
        .class("sky")
        .attrs(frame)
        .children(
          h.defs(
            h.path.attrs({ id: "peak-cloud", d: cloud }),
            h.path.attrs({
              id: "peak-pine",
              d: "M0 0h1v2h1v2h-1v1h2v2h-1v1h1v2h1v2H3v1H2v1h2v1h1v2H3v1H1v2H0v-2h-2v-1h-2v-2h1v-1h2v-1h-1v-1h-1v-2h1V8h1V7h-1V5h2V4h-1V2h1Z",
            }),
          ),
          ...Array.from({ length: 4 }, (_, i) =>
            h.path.class("stars").attrs({
              d: stars.filter((_, n) => n % 4 === i).join(""),
              style: `animation-delay:-${i * 1.77}s; animation-duration:${4.8 + i * 0.65}s`,
            }),
          ),
          h.g.class("meteor").children(
            h.path.attrs({ d: "M0 0h2v2H0Z", fill: "#ffda80" }),
            ...[1, 2, 3, 4, 5, 6].map((i) =>
              h.path.attrs({
                d: pixel(i * 2, -i),
                fill: "var(--glint)",
                opacity: `${1 - i * 0.13}`,
              }),
            ),
          ),
          h.g
            .class("clouds")
            .children(
              clouds.map((transform) => h.g(h.use.attrs({ href: "#peak-cloud", transform }))),
            ),
        ),
      h.svg.attrs(frame).children(
        ...layers.map(({ path, pines, lights, stones }, index) =>
          h.g.attr("fill", `var(--ridge-${index})`).children(
            h.path.attr("d", path),
            ...pines.map(({ left, top, size }) =>
              h.use.attrs({
                href: "#peak-pine",
                transform: `translate(${left} ${top - size}) scale(${size / 20})`,
              }),
            ),
            stones !== "" && h.path.attrs({ d: stones, fill: `var(--ridge-${index - 1})` }),
            lights !== "" && h.path.class("lights").attrs({ d: lights, fill: "#ffda78" }),
          ),
        ),
        ...fireflies.map(([x, y], i) =>
          h.rect.class("firefly").attrs({
            x: `${x}`,
            y: `${y}`,
            width: "1",
            height: "1",
            style: `animation-delay:-${i * 2.67}s; animation-duration:${5 + (i % 4)}s`,
          }),
        ),
      ),
    );
