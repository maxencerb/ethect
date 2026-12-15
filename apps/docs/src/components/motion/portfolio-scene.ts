/**
 * The painter of the portfolio read (`portfolio-scene.astro`): the calls are packed into one
 * aggregate3 envelope, sent in a single eth_call, executed at one block, and the envelope comes
 * back to be decoded in input order. Only the counts change with the number of tokens.
 */
import { text } from "../../client/dom.ts";
import { arc, between, cue, ease, placeCentered, show, spring } from "./kit.ts";
import { balances, block } from "./portfolio";

/** The scene is laid out on a 680 × 288 grid, its `viewBox`; the sprites are placed in its units. */
const width = 680;
const height = 288;

/** When the last value is decoded and the read is done. */
const doneAt = 13.41;

/** Puts `actor` at a point of the grid, scaled (`scaleY` apart, to squash it) and turned. */
function move(
  actor: HTMLElement | SVGSVGElement,
  left: number,
  top: number,
  scale = 1,
  angle = 0,
  scaleY = scale,
) {
  placeCentered(actor, (left / width) * 100, (top / height) * 100, scale, angle, scaleY);
}

export function portfolioScene(scene: HTMLElement) {
  const find = (selector: string) => scene.querySelector<HTMLElement>(selector)!;
  const headline = find(".headline");
  const peak = scene.querySelector<SVGSVGElement>(".peak")!;
  const node = scene.querySelector<SVGSVGElement>(".node")!;
  const lights = node.querySelectorAll("g");
  const nodeLabel = find(".node-label");
  const execution = find(".execution");
  const calls = find(".execution span");
  const slots = scene.querySelectorAll<HTMLElement>(".slot");
  const rows = Array.from(scene.querySelectorAll<HTMLElement>(".entry"), (entry) => ({
    entry,
    sign: entry.querySelector("span")!,
    original: entry.textContent.trim(),
  }));
  const envelope = find(".envelope");
  const flap = envelope.querySelector("path")!;
  const stamp = find(".stamp");
  const action = find(".stamp span");
  const quantity = find(".stamp small");
  const burst = scene.querySelector<SVGSVGElement>(".burst")!;
  const stars = burst.querySelectorAll("path");

  /** Bursts the stars out from a point of the grid, `radius` units at most. */
  function sparks(left: number, top: number, progress: number, radius: number) {
    show(burst, progress > 0 && progress < 1);
    if (progress === 0 || progress === 1) return;
    move(burst, left, top);
    stars.forEach((star, index) => {
      const angle = (index * Math.PI) / 6;
      const distance = 25 + (radius + (index % 2) * 20) * (1 - (1 - progress) ** 3);
      const horizontal = Math.cos(angle) * distance;
      const vertical = Math.sin(angle) * distance * 0.65 + progress ** 2 * 13;
      star.setAttribute(
        "transform",
        `translate(${horizontal} ${vertical}) rotate(${90 * progress + index * 40}) scale(${arc(progress)})`,
      );
    });
  }

  return (time: number, tokens: number) => {
    // The motions of this frame, each given by its start and end times.
    const progress = (start: number, end: number) => between(time, start, end);
    const glide = (start: number, end: number) => ease(progress(start, end));
    const bounce = (start: number, end: number) => arc(progress(start, end));
    const total = tokens + 1;
    const flight = progress(5.05, 6.45);
    const back = progress(9, 10.22);
    const response = time >= 9;
    const done = time >= doneAt;
    const hit = bounce(6.34, 6.83);

    text(
      headline,
      cue(time, [
        [0, `${total} calls in memory`],
        [2.5, "Encode with aggregate3"],
        [4.28, "Send 1 eth_call"],
        [6.5, "Execute at one block"],
        [9, "Return 1 response"],
        [10.25, "Decode in input order"],
        [doneAt, `${total} values · same block`],
      ]),
    );
    move(node, 582, 176, 1 + 0.04 * hit, hit * 6);
    lights.forEach((light, index) =>
      light.toggleAttribute("data-active", time >= 6.52 + index * 0.46),
    );
    nodeLabel.toggleAttribute("data-active", time >= 7.48);
    text(nodeLabel, time >= 7.48 ? `#${block}` : "Node · latest");
    move(nodeLabel, 582, 91 - 26 * (arc(flight) + arc(back)));
    execution.hidden = time < 6.5 || response;
    if (!execution.hidden) {
      text(calls, String(tokens));
      move(execution, 335, 175, 1 + 0.08 * bounce(6.5, 6.93));
    }

    // The calls are lifted into the envelope; their results come out of it one by one.
    let dance = 0;
    rows.forEach(({ entry, sign, original }, index) => {
      const top = 84 + 46 * index;
      const start = 10.75 + index * 0.53;
      const collect = progress(0.16 + index * 0.43, 0.89 + index * 0.43);
      const decode = progress(start, start + 1.07);
      slots[index].hidden = collect === 0 || decode === 1;
      entry.hidden = time >= 3.6 && time < start;
      if (entry.hidden) return;
      const more = `+${tokens - 2} more`;
      if (time < 3.6) {
        const fold = glide(2.88 + index * 0.06, 3.5 + index * 0.03);
        const lift = ease(collect);
        const packed = collect >= 0.9;
        entry.dataset.face = packed ? "packed" : "call";
        text(sign, packed ? "" : index === 3 ? more : original);
        move(
          entry,
          112 + 223 * lift,
          top +
            (215 - index * 18 - top) * lift -
            arc(collect) * (28 + index * 5) +
            (index * 18 - 29) * fold,
          (1 - 0.21 * lift) * (1 - 0.2 * fold),
          arc(collect) * (index % 2 ? 12 : -12),
        );
      } else {
        dance += bounce(start, start + 0.49);
        const value = index === 0 ? `${block}n` : index === 3 ? more : balances[index - 1];
        entry.dataset.face = decode < 0.5 ? "bytes" : "result";
        text(sign, decode < 0.5 ? "0x…" : value);
        const size = 0.64 + 0.36 * ease(decode);
        move(
          entry,
          335 - 223 * ease(decode),
          157 + (top - 157) * ease(decode) - arc(decode) * (30 - index * 4),
          size,
          -13 * arc(decode),
          size * (0.06 + 0.94 * Math.abs(Math.cos(Math.PI * decode))),
        );
      }
    });

    envelope.hidden = time < 3.48 || (!response && time >= 6.5);
    if (!envelope.hidden) {
      const seal = progress(3.55, 4.42);
      const open = progress(10.3, 10.95);
      const lid = (1 - seal) * 0.58 + open * 0.64;
      const size = response
        ? glide(9, 9.55)
        : (1 - glide(5.87, 6.5)) * spring(progress(3.48, 3.95));
      move(
        envelope,
        335 + 247 * (ease(flight) - ease(back)),
        184 - 52 * (arc(flight) + arc(back)),
        size,
        (arc(flight) - arc(back)) * 15,
      );
      envelope.toggleAttribute("data-response", response);
      envelope.toggleAttribute("data-open", open === 1);
      flap.setAttribute("d", `M4 6L85 ${62 - 94 * lid} 166 6Z`);
      stamp.style.transform = `scale(${open === 1 ? 1 : seal * (1 - open)})`;
      if (open === 1) {
        text(action, done ? `${total} values` : "Decode");
        text(quantity, "");
      } else {
        text(action, response ? "1 response" : time >= 4.28 ? "1 eth_call" : "aggregate3");
        text(quantity, `${total} ${response ? "results" : "calls"}`);
      }
    }

    // The mascot's path is a sum of moves, each added as it starts and kept once it ends.
    const jump = bounce(2.5, 3.26);
    const squash = bounce(3.22, 3.57);
    const kick = bounce(4.85, 5.55);
    const lift = bounce(9.92, 10.67);
    const stretch = 0.29 * squash + 0.1 * dance;
    const left =
      335 -
      68 * glide(4.32, 5.04) +
      68 * glide(5.15, 6.22) +
      130 * glide(9.42, 10.08) -
      130 * glide(13.02, 13.86) -
      16 * dance;
    const top =
      116 -
      26 * glide(0.4, 2.5) -
      21 * jump +
      50 * glide(3, 3.28) -
      30 * glide(3.32, 3.75) -
      20 * bounce(3.42, 4.02) -
      30 * kick -
      27 * lift +
      54 * glide(5.45, 6.43) -
      77 * glide(6.12, 6.62) +
      97 * glide(9.89, 10.37) -
      20 * dance -
      62 * bounce(13, 13.87) -
      84 * glide(13.04, 13.84);
    const tilt = -18 * dance + 8 * Math.sin(time * 7) * bounce(0.15, 2.5) + 16 * jump - 14 * kick;
    move(peak, left, top + 2 * Math.sin(time * 5), 1 + stretch, tilt, 1 - stretch);
    peak.dataset.face =
      time > 12.85
        ? "happy"
        : jump > 0.2 || kick > 0.1 || lift > 0.15
          ? "surprise"
          : Math.sin(time * 5) > 0.988
            ? "blink"
            : "smile";

    if (time < 6.5) sparks(335, 186, progress(3.26, 4.03), 82);
    else if (time < 9) sparks(582, 176, progress(7.46, 8.35), 55);
    else if (time < 12.7) sparks(335, 170, progress(10.34, 11.1), 84);
    else sparks(335, 102, progress(12.7, 13.55), 71);
  };
}
