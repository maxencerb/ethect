/**
 * The painter of the landing page's examples (`ExampleScene.astro`), also drawn in the traces of
 * the reference. Each story is an SVG whose parts are addressed by their `data-part` name.
 *
 * The landing page loads this module without the Effect runtime, so it writes the DOM itself
 * rather than through `client/dom.ts`, and imports nothing but the motion kit.
 */
import { arc, between, cue, ease, mix, spring } from "../motion/kit.ts";
import type { Run } from "./examples.ts";

/** From `from` to `to`, eased: the examples' moves start and end at rest. */
const slide = (from: number, to: number, step: number) => mix(from, to, ease(step));

/**
 * Rounds the numbers of an SVG attribute to three decimals: plenty for the eye, and a value that
 * barely moves keeps the same text, so `set` skips the write.
 */
const round = (value: number) => Math.round(value * 1000) / 1000;

/** The batch story's heading, by the time it appears. */
const batchHeadings = [
  [0, "Collect token reads"],
  [2.5, "Encode with aggregate3"],
  [4.28, "Send 1 eth_call"],
  [6.5, "Execute at one block"],
  [8.33, "Return 1 response"],
  [10.25, "Decode in input order"],
  [13, "3 values · same block"],
] as const;

/** The watch story's heading, by the time it appears. */
const watchHeadings = [
  [0, "Subscribe →"],
  [3, "← Subscription ID"],
  [6, "Read latest →"],
  [7.4, "← Current head"],
  [9, "Skip duplicate 104"],
  [12, "← New heads"],
  [15, "Unsubscribe →"],
  [17, "104 → 105 → 106"],
] as const;

export function animateExample(svg: SVGSVGElement) {
  const parts: Record<string, SVGElement> = {};
  const labels: Record<string, Text> = {};
  for (const part of svg.querySelectorAll<SVGElement>("[data-part]")) {
    const name = part.dataset.part!;
    parts[name] = part;
    const label = part.matches("text") ? part : part.querySelector("text");
    if (label?.firstChild instanceof Text) labels[name] = label.firstChild;
  }

  function set(name: string, key: string, value: string) {
    const part = parts[name];
    if (part.getAttribute(key) !== value) part.setAttribute(key, value);
  }

  function show(name: string, visible: boolean) {
    // A visible SVG child can override a hidden group when replaying or seeking.
    set(name, "visibility", visible ? "inherit" : "hidden");
    return visible;
  }

  function fill(name: string, color: string) {
    set(name, "fill", color.startsWith("#") ? color : `var(--${color})`);
  }

  function label(name: string, text: string, color?: string) {
    if (labels[name].data !== text) labels[name].data = text;
    if (color) fill(name, color);
  }

  function move(name: string, left: number, top: number, angle = 0, scale = 1, height = scale) {
    set(
      name,
      "transform",
      `translate(${round(left)} ${round(top)}) rotate(${round(angle)}) scale(${round(scale)} ${round(height)})`,
    );
  }

  function peak(
    left: number,
    top: number,
    size: number,
    angle: number,
    mood: string,
    squash: number,
  ) {
    move("peak", left, top, angle, (size * (1 + squash)) / 24, (size * (1 - squash)) / 24);
    set("peak", "data-face", mood);
  }

  function burst(left: number, top: number, step: number, radius: number) {
    if (!show("sparks", step > 0 && step < 1)) return;
    const size = ((1 - (1 - step) ** 3) * radius) / 54;
    move("sparks", left, top + step ** 2 * 15, step * 70, size, size * 0.75);
    set("sparks", "opacity", String(round(arc(step))));
  }

  // The time of the frame being drawn, and its motions, each given by its start and end times.
  let time = 0;
  const phase = (start: number, end: number) => between(time, start, end);
  const hop = (start: number, end: number) => arc(phase(start, end));
  const travel = (start: number, end: number) => ease(phase(start, end));

  function batch() {
    const fly = phase(5.05, 6.45);
    const back = phase(9, 10.22);
    const answer = time >= 8.33;
    const impact = hop(6.34, 6.83);
    const flight = arc(fly) + arc(back);
    label("heading", cue(time, batchHeadings));
    move("node", 589, 176, impact * 6, 1 + 0.04 * impact);
    move("block", 578, 91 - 26 * flight);
    label("block", time >= 7.48 ? "#26534066" : "Node · latest", time >= 7.48 ? "mint" : "white");
    if (show("execute", time >= 6.5 && time < 9))
      move("execute", 334, 175, 0, spring(phase(6.5, 6.93)));

    let dance = 0;
    for (let index = 0; index < 3; index++) {
      const top = 103 + index * 46;
      const grab = phase(0.16 + index * 0.43, 0.89 + index * 0.43);
      const reveal = phase(10.75 + index * 0.53, 11.82 + index * 0.53);
      dance += hop(10.7 + index * 0.53, 11.19 + index * 0.53);
      fill(`light-${index}`, time >= 6.52 + index * 0.46 ? "mint" : "lilac");
      show(`slot-${index}`, grab > 0 && reveal < 1);
      if (show(`read-${index}`, time < 3.6)) {
        const fold = travel(2.88 + index * 0.06, 3.5 + index * 0.03);
        move(
          `read-${index}`,
          slide(105, 335, grab),
          slide(top, 215 - index * 18, grab) -
            arc(grab) * (28 + index * 5) +
            (index * 18 - 29) * fold,
          arc(grab) * (index % 2 ? 12 : -12),
          (1 - 0.21 * ease(grab)) * (1 - 0.2 * fold),
        );
        label(
          `read-${index}`,
          grab > 0.9
            ? ["0x95d89b41", "0x313ce567", "0x70a08231"][index]
            : ["symbol()", "decimals()", "balanceOf()"][index],
        );
      }
      if (show(`result-${index}`, reveal > 0)) {
        const scale = 0.64 + 0.36 * ease(reveal);
        move(
          `result-${index}`,
          slide(335, 105, reveal),
          slide(157, top, reveal) - arc(reveal) * (30 - index * 4),
          -13 * arc(reveal),
          scale,
          scale * (0.06 + 0.94 * Math.abs(Math.cos(Math.PI * reveal))),
        );
        show(`raw-${index}`, reveal < 0.5);
        show(`value-${index}`, reveal >= 0.5);
      }
    }

    const scale = time < 6.5 ? 1 - travel(5.87, 6.5) : travel(9, 9.55);
    if (show("packet", time >= 3.48 && scale > 0)) {
      const seal = phase(3.55, 4.42);
      const open = phase(10.3, 10.95);
      const lid = (1 - seal) * 0.58 + open * 0.64;
      fill("wrap", answer ? "mint" : "gold");
      fill("lid", answer ? "#51c6b3" : "#eaa338");
      set("lid", "d", `M-83 -36L0 ${round(20 - 94 * lid)} 83 -36`);
      move("seal", 0, 5, 0, seal * (1 - open));
      label("message", answer ? "1 response" : time >= 4.28 ? "1 eth_call" : "aggregate3");
      label("count", answer ? "3 results" : "3 calls");
      show("decode", open > 0.8);
      label("decode", time < 13 ? "Decode" : "3 values");
      move(
        "packet",
        335 + 254 * (ease(fly) - ease(back)),
        184 - 52 * flight,
        (arc(fly) - arc(back)) * 15,
        scale * spring(phase(3.48, 3.95)),
      );
    }

    const jump = hop(2.5, 3.26);
    const kick = hop(4.85, 5.55);
    const lift = hop(9.92, 10.67);
    const left =
      335 -
      68 * travel(4.32, 5.04) +
      68 * travel(5.15, 6.22) +
      130 * (travel(9.42, 10.08) - travel(13.02, 13.86)) -
      16 * dance;
    const top =
      116 -
      26 * travel(0.4, 2.5) -
      21 * jump +
      37 * travel(3, 3.28) -
      12 * travel(3.32, 3.56) -
      26 * hop(3.42, 4.02) -
      30 * kick -
      27 * lift +
      54 * travel(5.45, 6.43) -
      91 * travel(6.12, 6.62) +
      97 * travel(9.89, 10.37) -
      20 * dance -
      70 * hop(13, 13.87) -
      84 * travel(13.04, 13.84);
    const tilt = -18 * dance + 8 * Math.sin(time * 7) * hop(0.15, 2.5) + 16 * jump - 14 * kick;
    const face =
      time > 12.83
        ? "happy"
        : jump > 0.2 || kick > 0.1 || lift > 0.15
          ? "oh"
          : Math.sin(time * 5) > 0.988
            ? "blink"
            : "smile";
    peak(left, top + 2 * Math.sin(time * 5), 60, tilt, face, 0.29 * hop(3.22, 3.57) + 0.1 * dance);
    if (time < 6.5) burst(335, 186, phase(3.26, 4.03), 82);
    else if (time < 9) burst(589, 178, phase(7.46, 8.35), 55);
    else if (time < 12.7) burst(335, 170, phase(10.34, 11.1), 84);
    else burst(335, 102, phase(12.7, 13.55), 71);
  }

  function send() {
    const sent = phase(3.1, 4.6);
    const included = phase(6.7, 7.85);
    const delivered = phase(8.25, 9.82);
    const stamp = hop(1.3, 2.1);
    const signed = time >= 1.8;
    const mined = time >= 7.85;
    const station = time < 3.1 ? 0 : time < 6.7 ? 1 : 2;
    for (let index = 0; index < 3; index++) {
      fill(`station-${index}`, station === index ? "gold" : "white");
      fill(`light-${index}`, time > 4.1 + index * 0.35 ? "mint" : "ink");
    }
    const impact = hop(7.7, 8.2);
    move("block", 568, 164, impact * 6, 1 + 0.07 * impact);
    fill("page", mined ? "mint" : "#e3dafb");
    fill("entry", mined ? "gold" : "white");
    label("included", mined ? "Your tx" : "…");
    if (show("transfer", time < 4.6 || (time >= 6.7 && !mined))) {
      move(
        "transfer",
        112 + 228 * (ease(sent) + ease(included)),
        110 - 19 * arc(sent) - 36 * arc(included) + 56 * ease(included),
        8 * (arc(sent) - arc(included)),
        time >= 6.7 ? spring(phase(6.7, 7.05)) * (1 - phase(7.56, 7.85)) : 1 - phase(4.35, 4.6),
      );
      if (show("signature", time > 1.7)) move("signature", 53, 17, -9, spring(phase(1.7, 2.23)));
    }
    peak(
      slide(199, 236, sent),
      153 - 42 * stamp + 26 * arc(sent) - 13 * arc(delivered) + 2 * Math.sin(time * 5),
      56,
      12 * stamp - 8 * arc(delivered),
      time >= 8
        ? "happy"
        : time >= 5 && time < 5.85
          ? "oh"
          : Math.sin(time * 4) > 0.98
            ? "blink"
            : "smile",
      0.13 * hop(1.76, 2.13),
    );
    if (show("stamp", time > 1.3 && time < 2.35))
      move("stamp", 144, 70 + 20 * stamp, 0, 1 - phase(1.92, 2.35));
    if (time < 6.7) burst(143, 110, phase(1.8, 2.5), 43);
    else burst(568, 164, phase(7.8, 8.5), 75);
    label("wallet", signed ? "Signed" : "Sign?", signed ? "mint" : "white");
    label(
      "pending",
      time < 4.6 ? "Waiting" : mined ? "Included" : "Pending",
      time < 4.6 ? "white" : mined ? "mint" : "gold",
    );
    label("number", mined ? "#21004114" : "Next block", mined ? "mint" : "white");
    if (show("hash", time >= 4.6 && time < 6.7)) move("hash", 340, 109, 0, spring(phase(4.6, 5.1)));
    if (show("receipt", time >= 8.25)) {
      move(
        "receipt",
        slide(568, 338, delivered),
        slide(164, 103, delivered) - 32 * arc(delivered),
        -10 * arc(delivered),
        spring(phase(8.25, 8.71)),
      );
    }
  }

  function reject() {
    const walk = phase(0.1, 1.56);
    const drop = phase(3.17, 3.62);
    const fall = phase(4.08, 6.32);
    const caught = hop(6.2, 6.98);
    const pop = phase(7.13, 8.27);
    if (show("gate", drop > 0)) move("gate", 0, 115, 0, 1, drop);
    fill("prompt", drop === 1 ? "rose" : "gold");
    show("question", drop < 1);
    show("declined", drop === 1);
    label(
      "outcome",
      time < 3.25 ? "Sign deposit?" : "Nothing sent",
      time < 3.25 ? "white" : "rose",
    );
    if (show("coin", time > 1.43 && time < 3.8)) {
      move(
        "coin",
        379,
        173 - 20 * hop(1.7, 2.66),
        12,
        spring(phase(1.43, 2.02)) * (1 - phase(3.25, 3.8)),
      );
    }
    peak(
      slide(78, 321, walk) - 101 * travel(3.28, 4),
      190 -
        11 * Math.abs(Math.sin(walk * Math.PI * 4)) -
        12 * arc(fall) +
        6 * caught -
        18 * arc(pop),
      66,
      walk < 1 ? 8 * Math.sin(walk * 13) : Math.sin(24 * drop) * arc(drop) * 11 + caught * 7,
      time < 3.3 ? (Math.sin(time * 5) > 0.98 ? "blink" : "smile") : time < 7.2 ? "oh" : "happy",
      caught * 0.18,
    );
    if (show("basket", time > 3.7))
      move("basket", 321, 180 + caught * 9, 0, spring(phase(3.7, 4.48)));
    if (show("failure", time >= 3.62 && time < 6.88)) {
      move(
        "failure",
        slide(408, 321, fall),
        slide(118, 169, fall) - 72 * arc(fall),
        -13 + 25 * arc(fall),
        spring(phase(3.62, 4.15)) * (1 - phase(6.13, 6.88)),
      );
    }
    burst(321, 163, phase(6.3, 7.03), 62);
    if (show("reply", pop > 0)) move("reply", 240, 92, 0, spring(pop));
  }

  function retry() {
    const starts = [0, 2.65, 6.8];
    const ends = [1.15, 3.8, 7.95];
    const first = phase(ends[0], starts[1]);
    const second = phase(ends[1], starts[2]);
    const left = 88 + 168 * first + 336 * second;
    const attempt = time < starts[1] ? 0 : time < starts[2] ? 1 : 2;
    const finished = time >= ends[attempt];
    const success = time >= ends[2];
    label(
      "status",
      success ? "Balance returned · 2 ETH" : finished ? "TransportError" : "Reading balance…",
      success ? "mint" : finished ? "rose" : "white",
    );
    set("distance", "d", `M88 156H${round(left)}`);
    for (let index = 0; index < 3; index++) {
      const started = time >= starts[index];
      const done = time >= ends[index];
      const last = index === 2;
      if (!last && show(`wait-${index}`, done))
        fill(`wait-${index}`, time < starts[index + 1] ? "gold" : "white");
      const bounce = phase(ends[index], ends[index] + 0.45);
      move(
        `marker-${index}`,
        0,
        0,
        last ? 0 : Math.sin(5 * Math.PI * bounce) * arc(bounce) * 12,
        1 + 0.15 * arc(bounce),
      );
      fill(`dot-${index}`, done ? (last ? "mint" : "rose") : started ? "gold" : "white");
      show(`idle-${index}`, !started);
      show(`result-${index}`, done);
      if (show(`busy-${index}`, started && !done))
        move(`busy-${index}`, 0, 0, (time - starts[index]) * 360);
      label(
        `attempt-${index}`,
        done ? (last ? "Success" : "Failed") : started ? "Reading" : "Waiting",
        done ? (last ? "success" : "error") : "muted",
      );
    }
    const leap = Math.abs(Math.sin(Math.PI * (first + 2 * second)));
    const happy = hop(7.95, 8.65);
    peak(
      left,
      101 - 18 * leap - 22 * happy - 3 * Math.sin(time * 5),
      55,
      leap * 10 + happy * 12,
      success
        ? "happy"
        : finished && leap < 0.45
          ? "oh"
          : Math.sin(time * 5) > 0.98
            ? "blink"
            : "smile",
      0.13 * hop(ends[attempt], ends[attempt] + 0.3),
    );
    burst(592, 92, phase(7.95, 8.85), 54);
  }

  function watch() {
    // All four deliveries start at the node. The queued duplicate bounces
    // off the first slot and never contributes to Stream.take(3).
    const stream = [
      { start: 7.4, end: 8.9, slot: 0 },
      { start: 9.1, end: 10.65, slot: 0 },
      { start: 12, end: 13.38, slot: 1 },
      { start: 13.5, end: 14.92, slot: 2 },
    ];
    const count = stream.filter(({ end }, i) => i !== 1 && time >= end).length;
    const opened = time >= 4.5;
    const closed = time >= 17;
    label("counter", `${count} of 3`);
    label("console", count ? `#${103 + count}` : ">_");
    label("socket", closed ? "Closed" : opened ? "ID 0x7" : "Opening");
    show("wire", opened && !closed);
    for (let i = 0; i < 3; i++)
      fill(`bulb-${i}`, closed ? "white" : Math.floor(time * 4) % 3 === i ? "gold" : "mint");

    const subscribe = travel(0.55, 2.5);
    const ack = travel(3, 4.5);
    const read = travel(6.1, 7.35);
    const close = travel(15.15, 16.9);
    const outbound = time < 3 || (time >= 6 && time < 7.4) || time >= 15;
    const trip = time < 3 ? subscribe : time < 6 ? ack : time < 7.4 ? read : close;
    const left = 235 + 210 * (outbound ? trip : 1 - trip);
    const sending = time < 7.4 || (time >= 15 && !closed);
    if (show("message", sending)) {
      label(
        "payload",
        time < 3 ? "newHeads" : time < 6 ? "ID 0x7" : time < 7.4 ? "latest" : "Stop 0x7",
      );
      fill("paper", outbound ? "gold" : "mint");
      move("message", left, 145 - 8 * arc(trip), (outbound ? 4 : -4) * arc(trip));
    }
    label("heading", cue(time, watchHeadings));
    let catchX = 0;
    let catchY = 0;
    for (const [i, { start, end, slot }] of stream.entries()) {
      if (!show(`head-${i}`, time >= start && (i !== 1 || time < 11.6))) continue;
      const arrive = travel(start, end);
      const discard = i === 1 ? phase(end, 11.6) : 0;
      const x = 231 + slot * 108;
      const destination = i === 1 ? 155 : 239;
      move(
        `head-${i}`,
        530 + (x - 530) * arrive + 60 * discard,
        145 + (destination - 145) * arrive - 28 * arc(arrive) - 46 * arc(discard),
        -10 * arc(arrive) + discard * 25,
        spring(phase(start, start + 0.4)) * (1 - discard),
      );
      const caught = hop(end - 0.25, end + 0.25);
      catchX += (x - 340) * caught;
      catchY += 12 * caught;
    }
    const follow = travel(7.4, 8.3);
    const courier =
      time < 7.4
        ? left
        : time < 15
          ? 445 - 105 * follow + catchX
          : 340 - 105 * travel(15, 15.26) + 210 * close - 105 * travel(17, 17.65);
    const nod = hop(10.47, 11.22);
    peak(
      courier,
      92 + catchY - 5 * arc(trip) + 2 * Math.sin(time * 5),
      56,
      nod * Math.sin(time * 19) * 13 + (outbound ? 1 : -1) * arc(trip) * 8,
      count === 3 ? "happy" : nod > 0.05 ? "oh" : "smile",
      catchY * 0.01,
    );
    if (closed) burst(340, 99, phase(17.1, 17.98), 65);
    else burst(340, 144, 0, 0);
  }

  const draw = { batch, send, reject, retry, watch }[svg.dataset.story as Run["id"]];
  return (position: number) => {
    time = position;
    draw();
  };
}
