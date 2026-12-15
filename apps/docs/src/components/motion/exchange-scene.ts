/**
 * The painter of the exchanges between the app and a peer (`ExchangeScene.astro`): a courier
 * carries the payload across the link, encoding it on the way out and decoding it on the way
 * back, and the output cells take the values it delivers.
 */
import { text } from "../../client/dom.ts";
import { arc, blinkLights, clamp, ease, mix, progress } from "./kit.ts";
import type { Exchange } from "./trace";

type Step = Exchange["moves"][number];

/** Where the courier works, in % of the stage: the app's workspace and the peer's. */
const appSide = 36;
const peerSide = 64;

/**
 * The payload as the courier writes it, `elapsed` seconds into its step: an encoding fills in
 * byte pair by byte pair, a decoding types in, and anything else shows whole.
 */
function payload(action: Step[1], value: string, elapsed: number) {
  if (action === "encode") {
    const count = Math.floor(progress(elapsed, 0.46, 0.68) * 4);
    const prefix = value.startsWith("0x") ? 2 : 0;
    // The ellipsis stands for the omitted middle of a word, never an extra byte.
    const omitted = value.includes("…") && count > 2 ? 1 : 0;
    return value.slice(0, prefix + count * 2 + omitted);
  }
  if (action === "decode")
    return value.slice(0, Math.ceil(progress(elapsed, 0.08, 0.68) * value.length));
  return value;
}

// Positions are percentages of the stage. Carry the payload between the two
// workspaces, leaving the data on screen long enough to read at either end.
export function exchangeScene(scene: HTMLElement) {
  const stories: (Exchange | null)[] = JSON.parse(scene.dataset.exchange!);
  const find = (selector: string) => scene.querySelector<HTMLElement | SVGElement>(selector)!;
  const cargo = find(".cargo");
  const tag = find(".tag");
  const data = find(".data");
  const peak = find(".courier");
  const seal = find(".seal");
  const burst = find(".burst");
  const bytes = scene.querySelectorAll<HTMLElement>(".byte");
  const dots = scene.querySelectorAll<HTMLElement>(".link i");
  const endpoints = scene.querySelectorAll<HTMLElement>(".endpoint");
  const output = find(".output");
  const cells = [...output.children] as HTMLElement[];
  let current: Exchange | null;
  let previous: Step | undefined;

  /** Labels one output cell per slot of `story`, cloning cells when it has more slots. */
  function chooseStory({ slots }: Exchange) {
    while (cells.length < slots.length) {
      const cell = cells[0].cloneNode(true) as HTMLElement;
      cells.push(cell);
      output.append(cell);
    }
    cells.forEach((cell, i) => {
      cell.hidden = i >= slots.length;
      if (!cell.hidden) text(cell.firstElementChild!, slots[i][0]);
    });
  }

  /** Tucks the byte pairs of an encoding under the stamp, one by one. */
  function drawBytes(encoding: boolean, elapsed: number, enter: number) {
    bytes.forEach((unit, i) => {
      const travel = ease(progress(elapsed, 0.17 + i * 0.17, 0.46));
      unit.hidden = !encoding || travel === 1;
      if (unit.hidden) return;
      unit.style.left = `${mix(56 + 6.6 * i, 40, travel)}%`;
      unit.style.top = `${52 - 11 * arc(travel)}%`;
      unit.style.transform = `scale(${enter}) rotate(${-12 * arc(travel)}deg)`;
    });
  }

  return (index: number, time: number) => {
    const story = stories[index];
    if (current !== story) {
      current = story;
      scene.hidden = !story;
      if (story) chooseStory(story);
    }
    if (!story) return;
    const { moves, slots } = story;
    const position = moves.findLastIndex(([start]) => time >= start);
    const move = moves[position];
    const [start, action, label, value] = move;
    const elapsed = time - start;
    const phase = (delay: number, length: number) => progress(elapsed, delay, length);
    // The step's motions fit before the next step starts.
    const duration = Math.min(1.65, (moves[position + 1]?.[0] ?? start + 2) - start);
    const outbound = action === "send";
    const inbound = action === "receive" || action === "push" || action === "reject";
    const local = !outbound && !inbound && action !== "remote";
    const working = action === "encode" || action === "decode";
    const travel = ease(phase(duration * 0.1, duration * 0.75));
    const flight = outbound || inbound ? arc(travel) : 0;
    const direction = outbound ? 1 : -1;
    const left = local
      ? appSide
      : action === "remote"
        ? peerSide
        : 50 + direction * (travel - 0.5) * 28;
    const enter = position === 0 ? 1 : ease(phase(0, 0.32));
    const press = arc(phase(0.25, 0.44));
    // The courier is happy once it decoded, or finished the story in the app.
    const finish =
      (action === "decode" || (position === moves.length - 1 && local && action !== "skip")) &&
      elapsed >= 0.8;
    if (move !== previous) {
      previous = move;
      scene.dataset.action = action;
      text(tag, label);
      if (action === "encode") {
        const pairs = value.replace(/^0x/, "").replace("…", "").match(/../g)!;
        bytes.forEach((unit, i) => text(unit, pairs[i]));
      }
    }
    drawBytes(action === "encode", elapsed, enter);
    text(data, payload(action, value, elapsed));
    const shake = action === "skip" ? Math.sin(phase(0, 0.6) * Math.PI * 6) * press : 0;
    scene.style.setProperty("--left", `${left}%`);
    cargo.style.transform = `translate(${shake * 4}%, ${-flight * 12}%) rotate(${direction * flight * 4}deg) scale(${0.83 + enter * 0.17}, ${0.6 + enter * 0.4})`;
    seal.style.transform = `translateY(${-60 * (1 - enter)}%) rotate(${-20 * press}deg) scale(${enter})`;
    // A pushed item can start at the node while the courier is still in the app.
    const prior = moves[position - 1]?.[1];
    const wasRight = prior === "remote" || prior === "send";
    const startLeft = wasRight ? peerSide : appSide;
    const follow = position === 0 ? 1 : ease(phase(0, 0.5));
    const hop = arc(follow);
    const squash = 0.14 * press;
    peak.style.left = `${startLeft + (left - startLeft) * follow}%`;
    peak.style.transform = `translateY(${-14 * flight - 13 * hop + 3 * Math.sin(time * 5)}%) rotate(${direction * 8 * flight + press * 7}deg) scale(${1 + squash},${1 - squash})`;
    peak.style.setProperty("--happy", finish ? "1" : "0");
    peak.style.setProperty(
      "--oh",
      action === "reject" || action === "skip" || flight > 0.3 ? "1" : "0",
    );
    peak.style.setProperty("--blink", Math.sin(time * 3.6) > 0.98 ? "1" : "0");
    dots.forEach((dot, i) => {
      const along = clamp((travel - 0.045 * i) * 1.1);
      dot.style.left = `${(outbound ? along : 1 - along) * 100}%`;
      dot.style.opacity = String(flight * (1 - i * 0.23));
    });
    const onRight = left > 50;
    endpoints.forEach((endpoint, i) => {
      const busy = onRight === (i === 1);
      endpoint.toggleAttribute("data-busy", busy);
      endpoint.style.transform = `scale(${1 + (busy ? 0.06 * arc(phase(duration * 0.74, 0.38)) : 0)})`;
      blinkLights(endpoint, busy, time);
    });
    const pop = phase(working ? 0.88 : 0.64, 0.5);
    burst.style.opacity = String(working || action === "sign" || finish ? arc(pop) : 0);
    burst.style.transform = `scale(${0.65 + 0.85 * pop}) rotate(${30 * pop}deg)`;
    // Each cell shows its slot's latest update, and bounces when it lands.
    slots.forEach(([, ...updates], i) => {
      const update = updates.findLast(([at]) => time >= at);
      const cell = cells[i].lastElementChild! as HTMLElement;
      text(cell, update?.[1] ?? "—");
      const land = update && update[0] > 0 ? arc(progress(time, update[0], 0.52)) : 0;
      cell.style.transform = `translateY(${-18 * land}%) scale(${1 + 0.08 * land})`;
    });
  };
}
