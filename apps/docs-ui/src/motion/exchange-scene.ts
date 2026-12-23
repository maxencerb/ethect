import type { Exchange } from "./trace.ts";

const ease = (value: number) => value * value * (3 - 2 * value);
const arc = (value: number) => Math.sin(Math.PI * value);

function text(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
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
  let previous: Exchange["moves"][number] | undefined;

  return (index: number, time: number) => {
    const story = stories[index] ?? null;
    if (current !== story) {
      current = story;
      scene.hidden = !story;
      if (story) {
        while (cells.length < story.slots.length) {
          const cell = cells[0]!.cloneNode(true) as HTMLElement;
          cells.push(cell);
          output.append(cell);
        }
        cells.forEach((cell, i) => {
          cell.hidden = i >= story.slots.length;
          if (!cell.hidden) text(cell.firstElementChild!, story.slots[i]![0]);
        });
      }
    }
    if (!story) return;
    const { moves, slots } = story;
    const position = moves.findLastIndex(([start]) => time >= start);
    const move = moves[position]!;
    const [start, action, label, value] = move;
    const elapsed = time - start;
    const phase = (delay: number, length: number) =>
      Math.min(1, Math.max(0, (elapsed - delay) / length));
    const duration = Math.min(1.65, (moves[position + 1]?.[0] ?? start + 2) - start);
    const outbound = action === "send";
    const inbound = action === "receive" || action === "push" || action === "reject";
    const local = !outbound && !inbound && action !== "remote";
    const working = action === "encode" || action === "decode";
    const travel = ease(phase(duration * 0.1, duration * 0.75));
    const flight = outbound || inbound ? arc(travel) : 0;
    const direction = outbound ? 1 : -1;
    const left = local ? 36 : action === "remote" ? 64 : 50 + direction * (travel - 0.5) * 28;
    const enter = position === 0 ? 1 : ease(phase(0, 0.32));
    const press = arc(phase(0.25, 0.44));
    const finish =
      (action === "decode" || (position === moves.length - 1 && local && action !== "skip")) &&
      elapsed >= 0.8;
    if (move !== previous) {
      previous = move;
      scene.dataset.action = action;
      text(tag, label);
      if (action === "encode") {
        const pairs = value.replace(/^0x/, "").replace("…", "").match(/../g)!;
        bytes.forEach((unit, i) => text(unit, pairs[i] ?? ""));
      }
    }
    // Tuck the byte pairs under the stamp one by one. The ellipsis stands
    // for the omitted middle of a word, never an extra byte.
    const encoding = action === "encode";
    bytes.forEach((unit, i) => {
      const travel = ease(phase(0.17 + i * 0.17, 0.46));
      unit.hidden = !encoding || travel === 1;
      if (unit.hidden) return;
      const origin = 56 + 6.6 * i;
      unit.style.left = `${origin + (40 - origin) * travel}%`;
      unit.style.top = `${52 - 11 * arc(travel)}%`;
      unit.style.transform = `scale(${enter}) rotate(${-12 * arc(travel)}deg)`;
    });
    if (encoding) {
      const count = Math.floor(phase(0.46, 0.68) * 4);
      const prefix = value.startsWith("0x") ? 2 : 0;
      const omitted = value.includes("…") && count > 2 ? 1 : 0;
      text(data, value.slice(0, prefix + count * 2 + omitted));
    } else {
      text(
        data,
        action === "decode" ? value.slice(0, Math.ceil(phase(0.08, 0.68) * value.length)) : value,
      );
    }
    const shake = action === "skip" ? Math.sin(phase(0, 0.6) * Math.PI * 6) * press : 0;
    scene.style.setProperty("--left", `${left}%`);
    cargo.style.transform = `translate(${shake * 4}%, ${-flight * 12}%) rotate(${direction * flight * 4}deg) scale(${0.83 + enter * 0.17}, ${0.6 + enter * 0.4})`;
    seal.style.transform = `translateY(${-60 * (1 - enter)}%) rotate(${-20 * press}deg) scale(${enter})`;
    // A pushed item can start at the node while the courier is still in the app.
    const prior = moves[position - 1]?.[1];
    const wasRight = prior === "remote" || prior === "send";
    const startLeft = wasRight ? 64 : 36;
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
      const along = Math.max(0, Math.min(1, (travel - 0.045 * i) * 1.1));
      dot.style.left = `${(outbound ? along : 1 - along) * 100}%`;
      dot.style.opacity = String(flight * (1 - i * 0.23));
    });
    const onRight = left > 50;
    endpoints.forEach((endpoint, i) => {
      const busy = onRight === (i === 1);
      endpoint.toggleAttribute("data-busy", busy);
      endpoint.style.transform = `scale(${1 + (busy ? 0.06 * arc(phase(duration * 0.74, 0.38)) : 0)})`;
      for (let light = 0; light < 3; light++) {
        const lit = busy && Math.floor(time * 6) % 3 === light;
        endpoint.style.setProperty(`--light-${light}`, lit ? "var(--edge)" : "var(--white)");
      }
    });
    const pop = phase(working ? 0.88 : 0.64, 0.5);
    burst.style.opacity = String(working || action === "sign" || finish ? arc(pop) : 0);
    burst.style.transform = `scale(${0.65 + 0.85 * pop}) rotate(${30 * pop}deg)`;
    slots.forEach(([, ...updates], i) => {
      const update = updates.findLast(([at]) => time >= at);
      const cell = cells[i]!.lastElementChild! as HTMLElement;
      text(cell, update?.[1] ?? "—");
      const land = update && update[0] > 0 ? arc(Math.min(1, (time - update[0]) / 0.52)) : 0;
      cell.style.transform = `translateY(${-18 * land}%) scale(${1 + 0.08 * land})`;
    });
  };
}
