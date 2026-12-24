import { destinations, type Demo, type Move } from "./demo.ts";

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => x * x * (3 - 2 * x);
const arc = (x: number) => Math.sin(x * Math.PI);
const isRow = (kind: Move[0]) => ["queue", "chain", "fork", "dedupe"].includes(kind);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clock = (time: number) => (start: number, duration: number) =>
  ease(clamp((time - start) / duration));

function label(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}
function place(el: HTMLElement | SVGElement, x: number, y: number, size = 1, angle = 0) {
  el.style.left = x + "%";
  el.style.top = y + "%";
  el.style.transform = `rotate(${angle}deg) scale(${size})`;
}

function localWork(bench: HTMLElement) {
  const tiles = [...bench.querySelectorAll<HTMLElement>(".tile")];
  // Keep the operands readable after the moving copies have been packed.
  const originals = tiles.map((tile) => {
    const source = tile.cloneNode(false) as HTMLElement;
    source.setAttribute("data-original", "");
    source.hidden = true;
    tile.before(source);
    return source;
  });
  const tool = bench.querySelector<HTMLElement>(".tool")!;
  const answer = bench.querySelector<HTMLElement>(".result")!;
  const line = bench.querySelector<HTMLElement>(".line")!;
  return (
    [action, input, , result, failed]: Move,
    elapsed: number,
    local: boolean,
    initial: boolean,
  ) => {
    const at = clock(elapsed);
    const args = Array.isArray(input) ? input : [input];
    const row = isRow(action);
    const left = local ? 21 : 32;
    const finish = 100 - left;
    const turn = at(1.05, 0.46);
    const hit = arc(at(0.83, 0.82));
    const shake = failed ? Math.sin(24 * elapsed) * arc(at(1.25, 0.6)) : 0;
    line.hidden = action === "fork";
    tool.hidden = row;
    tool.style.setProperty("--checked", String(at(0.68, 0.46)));
    tool.style.setProperty("--progress", at(0.12, 1.58) * 100 + "%");
    place(
      tool,
      50,
      (local ? 53 : 50) + (action === "sign" ? 6 * hit : 0),
      1 + 0.15 * hit,
      action === "sign" ? -30 * hit : 0,
    );
    tiles.forEach((tile, i) => {
      const source = originals[i];
      tile.hidden = i >= args.length;
      if (tile.hidden || row) source.hidden = true;
      if (tile.hidden) return;
      const enter = initial ? 1 : at(0.12 * i, 0.3);
      const pulse = arc(at(0.3 + 0.36 * i, 0.58));
      const part = at(0.54 + 0.17 * i, 0.66);
      const selected = action === "select" && args[i] === result;
      tile.toggleAttribute("data-selected", (selected && part > 0.5) || (row && part === 1));
      const duplicate = action === "dedupe" && args.indexOf(args[i]) !== i;
      tile.toggleAttribute(
        "data-removed",
        (action === "fork" && i === 1 && elapsed > 0.42) || (duplicate && elapsed > 0.72),
      );
      label(tile, args[i]);
      if (row) {
        if (action === "dedupe") {
          const unique = [...new Set(args)];
          const compact = at(0.92, 0.73);
          const start = 50 + (i - (args.length - 1) / 2) * 13;
          const end = 50 + (unique.indexOf(args[i]) - (unique.length - 1) / 2) * 17;
          place(
            tile,
            mix(start, end, compact),
            48 - (duplicate ? 11 * arc(compact) : 0),
            enter * (duplicate ? 1 - compact : 1),
          );
          return;
        }
        const replaced = action === "fork" && i === 1;
        const change = at(0.7, 0.75);
        const slot = action === "fork" ? Math.min(i, 1) : i;
        const x =
          50 +
          (slot - (action === "fork" ? 0.5 : (args.length - 1) / 2)) *
            (local || args.length === 2 ? 22 : 17);
        const next = action === "fork" && i === 2;
        const y = 48 - 4 * pulse + (next ? -14 * (1 - change) : replaced ? 18 * change : 0);
        place(
          tile,
          x,
          y,
          next ? change : replaced ? 1 - change : enter,
          replaced ? 18 * change : 0,
        );
        return;
      }
      const y = 51 + 14 * (i - (args.length - 1) / 2);
      const merge =
        action === "pack" ||
        action === "hash" ||
        action === "sign" ||
        action === "store" ||
        selected;
      const scan = action === "select" && pulse > 0.4;
      const dx = merge ? part : 0;
      source.hidden = dx === 0;
      if (dx > 0) {
        label(source, args[i]);
        place(source, left, y, 0.94);
      }
      const size = enter * (1 + 0.065 * pulse) * (1 - dx ** 2);
      place(tile, mix(left, 50, dx), mix(y, 50, dx) - 2 * arc(dx), size, scan ? -5 : 0);
    });
    const sending = at(1.34, 0.73);
    const unfold = action === "hash" || action === "decode";
    const show = at(unfold ? 1.13 : 1.42, 0.82);
    let output = result;
    if (unfold && show < 1) {
      const n = Math.floor(result.length * show);
      output =
        result.slice(0, n) +
        (action === "hash"
          ? Array.from({ length: result.length - n }, (_, i) =>
              ((i * 11 + Math.floor(elapsed * 23)) % 16).toString(16),
            ).join("")
          : "▌");
    }
    label(answer, output);
    answer.hidden = elapsed < (unfold ? 1.13 : 1.42);
    if (row) place(answer, 50, 65, at(1.42, 0.46));
    else
      place(
        answer,
        mix(50, finish, sending) + shake,
        50 - 3 * arc(sending),
        unfold ? turn : at(1.42, 0.58),
      );
    return {
      x:
        mix(args.length > 1 ? 50 : left + 4, 50, at(0.05, 0.75)) +
        (row ? 0 : (finish - 50) * sending),
      tilt: 12 * hit + shake * 6,
      impact: hit,
    };
  };
}

function networkWork(scene: HTMLElement) {
  const lanes = [...scene.querySelectorAll<HTMLElement>(".lane")].map((lane) => ({
    lane,
    wire: lane.querySelector(".wire path")!,
    dot: lane.querySelector<HTMLElement>(".dot")!,
    packet: lane.querySelector<HTMLElement>(".packet")!,
  }));
  return ([action, request, , reply, failed]: Move, elapsed: number, targets: number[]) => {
    const incoming = action === "push" || action === "announce";
    const at = clock(elapsed);
    const send = incoming ? 1 : at(0.26, 0.9);
    const back = at(1.42, 1.03);
    const flip = at(1.1, 0.4);
    const flight = send - back;
    const peak = arc(send) - arc(back);
    const focus = arc(at(1, 0.65));
    lanes.forEach(({ lane, wire, dot, packet }, i) => {
      lane.hidden = i >= targets.length;
      if (lane.hidden) return;
      const inbound = incoming || flip >= 0.5;
      const y = targets[i];
      const color = inbound ? (failed ? "var(--rose)" : "var(--mint)") : "var(--gold)";
      lane.style.setProperty("--color", color);
      lane.toggleAttribute("data-inbound", inbound);
      const response = action === "both" ? reply.split(" · ")[i] : reply;
      label(packet, flip >= 0.5 ? response : String(request));
      const level = targets.length === 2 ? y : 52;
      const start = targets.length === 2 ? 40 + i * 11 : level;
      const end = y === 46 ? level : y - 2;
      const route = `M16 ${start} L27 ${level} H73 L84 ${end}`;
      if (wire.getAttribute("d") !== route) wire.setAttribute("d", route);
      const offset =
        mix(start, level, clamp(flight * 6)) + mix(0, end - level, clamp(flight * 6 - 5));
      place(dot, 16 + 68 * flight, offset);
      place(packet, 34 + 32 * flight, level - 2 * Math.abs(peak), 1, peak * 4);
      packet.style.scale = `1 ${Math.abs(Math.cos(Math.PI * flip))}`;
    });
    return { x: 34 + 32 * flight, tilt: peak * 10, impact: focus };
  };
}

// Derive the entire picture from the playhead. A jump, path switch or reduced-
// motion render must show the same state as playing all the preceding steps.
export function demoScene(scene: HTMLElement) {
  const demos: Demo[] = JSON.parse(scene.dataset.demo!);
  const runs = demos.map(({ api, app = "App", moves }) => ({
    api,
    app,
    moves,
    peers: [...new Set(moves.flatMap(([action]) => destinations(action)))],
    fields: [...new Set(moves.map(([, , field]) => field))],
  }));
  const find = (selector: string) => scene.querySelector<HTMLElement>(selector)!;
  const api = find(".api");
  const peers = [...scene.querySelectorAll<HTMLElement>(".peer")];
  const app = find(".app");
  const bench = find(".bench");
  const mascot = scene.querySelector<SVGElement>(".mascot")!;
  const spark = scene.querySelector<SVGElement>(".spark")!;
  const cells = [...scene.querySelectorAll<HTMLElement>(".memory div")];
  const localWorkAt = localWork(bench);
  const networkWorkAt = networkWork(scene);
  let current = -1;
  let previous: Move | undefined;
  let active: HTMLElement[] = [];
  let targets: number[] = [];
  return (index: number, time: number) => {
    const run = runs[index];
    const step = Math.min(run.moves.length - 1, Math.floor(time / 3));
    const elapsed = time - step * 3;
    const at = clock(elapsed);
    const move = run.moves[step];
    const [action, , field, , failed] = move;
    if (current !== index) {
      current = index;
      label(api, run.api);
      label(app.querySelector("span")!, run.app);
      scene.toggleAttribute("data-local", !run.peers.length);
      scene.toggleAttribute("data-pair", run.peers.length === 2);
      active = run.peers.map((name) => peers.find((el) => el.dataset.peer === name)!);
      peers.forEach((el) => {
        const i = active.indexOf(el);
        el.hidden = i === -1;
        el.style.top = (active.length === 2 ? 29 + i * 29 : 46) + "%";
      });
      cells.forEach((cell, i) => {
        cell.hidden = !run.fields[i];
        if (!cell.hidden) label(cell.firstElementChild!, run.fields[i]);
      });
    }
    if (previous !== move) {
      previous = move;
      scene.dataset.action = action;
      scene.toggleAttribute("data-row", isRow(action));
      scene.toggleAttribute("data-failed", !!failed);
      targets = destinations(action).map((name) =>
        active.length === 2 ? 29 + 29 * run.peers.indexOf(name) : 46,
      );
      bench.hidden = !!targets.length;
    }
    const remote = targets.length > 0;
    const network = networkWorkAt(move, elapsed, targets);
    const pose = remote ? network : localWorkAt(move, elapsed, !active.length, step === 0);
    const commit = remote ? 2.36 : 2.08;
    const ready = elapsed >= commit;
    const bounce = arc(at(commit, 0.54));
    const incoming = action === "push" || action === "announce";
    const busy = remote && elapsed < 1.78 && (incoming || elapsed > 0.82);
    app.toggleAttribute("data-busy", !busy && action !== "execute");
    active.forEach((el, i) => {
      const on =
        action === "execute" || (busy && targets.includes(active.length === 2 ? 29 + i * 29 : 46));
      el.toggleAttribute("data-busy", on);
      el.style.transform = `scale(${1 + (on ? 0.1 * pose.impact : 0)})`;
      for (let j = 0; j < 3; j++)
        el.style.setProperty(
          "--light-" + j,
          on && Math.floor(time * 6) % 3 === j ? "var(--edge)" : "var(--white)",
        );
    });
    const y = targets.length === 2 ? 43 : 29;
    const startX =
      step === 0
        ? pose.x
        : destinations(run.moves[step - 1][0]).length
          ? 34
          : isRow(run.moves[step - 1][0])
            ? 50
            : active.length
              ? 68
              : 79;
    const carry = at(0, 0.35);
    const x = mix(startX, pose.x, carry);
    place(
      mascot,
      x,
      y + 1.1 * Math.sin(time * 4) - 3 * bounce + 2 * pose.impact,
      1,
      pose.tilt - 6 * arc(carry),
    );
    mascot.style.setProperty("--blink", Math.sin(time * 4) > 0.985 ? "1" : "0");
    mascot.style.setProperty("--happy", ready && !failed ? "1" : "0");
    mascot.style.setProperty("--oh", failed && elapsed > 1.2 ? "1" : "0");
    place(spark, x, y, 0.55 + bounce * 0.6, 30 * bounce);
    spark.style.opacity = String(failed ? 0 : bounce * 0.85);
    for (const [i, name] of run.fields.entries()) {
      const cell = cells[i];
      const writing = name === field;
      const value = cell.lastElementChild! as HTMLElement;
      let j = step - (ready ? 0 : 1);
      while (j >= 0 && run.moves[j][2] !== name) j--;
      const last = run.moves[j];
      label(value, last?.[3] ?? "—");
      cell.toggleAttribute("data-write", writing);
      cell.toggleAttribute("data-error", !!last?.[4]);
      value.style.transform = writing
        ? `translateY(${-14 * bounce}%) scale(${1 + 0.08 * bounce})`
        : "";
    }
  };
}
