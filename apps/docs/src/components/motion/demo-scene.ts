/**
 * The painter of the operation demos (`DemoScene.astro`). A demo plays one move every three
 * seconds: work on the bench in the app, or a request and its reply on the wires to a peer.
 * The mascot carries each move and the memory cells show the field it writes.
 */
import { attribute, text } from "../../client/dom.ts";
import { destinations, type Demo, type Move } from "./demo.ts";
import { arc, blinkLights, clamp, eased, mix, place } from "./kit.ts";

/** Each move of a demo plays for this many seconds. */
const moveLength = 3;

/** The moves that lay their operands out in a row instead of packing them into one answer. */
const isRow = (kind: Move[0]) => ["queue", "chain", "fork", "dedupe"].includes(kind);

/** The height of a peer, in % of the stage: two peers are stacked, a single one is centered. */
const peerTop = (slot: number, pair: boolean) => (pair ? 29 + slot * 29 : 46);

/**
 * The column, in % of the stage, the bench takes its operands from; the answer leaves from the
 * mirrored column. With no peer to make room for, both sit nearer the edges.
 */
const inputColumn = (local: boolean) => (local ? 21 : 32);

/** Where the mascot stands at the end of `move`: by the wires, over a row, or by the answer. */
const restingX = (move: Move, local: boolean) =>
  destinations(move[0]).length ? 34 : isRow(move[0]) ? 50 : 100 - inputColumn(local);

/**
 * The answer while it is revealed (`shown` below 1): a hash's digits churn until they settle,
 * and decoded text types in behind a cursor.
 */
function revealing(action: Move[0], result: string, shown: number, elapsed: number) {
  const settled = Math.floor(result.length * shown);
  const rest =
    action === "hash"
      ? Array.from({ length: result.length - settled }, (_, i) =>
          ((i * 11 + Math.floor(elapsed * 23)) % 16).toString(16),
        ).join("")
      : "▌";
  return result.slice(0, settled) + rest;
}

/** Where the mascot is and how it leans, as a move draws it. */
interface Pose {
  readonly x: number;
  readonly tilt: number;
  readonly impact: number;
}

/** The painter of the moves done in the app: the operands, the tool and the answer. */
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

  return function draw(
    [action, input, , result, failed]: Move,
    elapsed: number,
    local: boolean,
    initial: boolean,
  ): Pose {
    const at = eased(elapsed);
    const args = Array.isArray(input) ? input : [input];
    const row = isRow(action);
    const left = inputColumn(local);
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
      text(tile, args[i]);
      if (row) {
        if (action === "dedupe") {
          // Duplicates hop out of the row while the unique operands close up.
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
        // A fork drops its second operand and slides the third into its place.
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
      // The other moves pack their operands into the tool, from a column on the left.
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
        text(source, args[i]);
        place(source, left, y, 0.94);
      }
      const size = enter * (1 + 0.065 * pulse) * (1 - dx ** 2);
      place(tile, mix(left, 50, dx), mix(y, 50, dx) - 2 * arc(dx), size, scan ? -5 : 0);
    });
    const sending = at(1.34, 0.73);
    const unfold = action === "hash" || action === "decode";
    const appear = unfold ? 1.13 : 1.42;
    const shown = at(appear, 0.82);
    text(answer, unfold && shown < 1 ? revealing(action, result, shown, elapsed) : result);
    answer.hidden = elapsed < appear;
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

/** The painter of the moves that reach peers: a packet on each wire, out and back. */
function networkWork(scene: HTMLElement) {
  const lanes = [...scene.querySelectorAll<HTMLElement>(".lane")].map((lane) => ({
    lane,
    wire: lane.querySelector(".wire path")!,
    dot: lane.querySelector<HTMLElement>(".dot")!,
    packet: lane.querySelector<HTMLElement>(".packet")!,
  }));

  return function draw(
    [action, request, , reply, failed]: Move,
    elapsed: number,
    targets: number[],
  ): Pose {
    // Pushed events start at the peer: they only travel back.
    const incoming = action === "push" || action === "announce";
    const at = eased(elapsed);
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
      text(packet, flip >= 0.5 ? response : String(request));
      // The wire leaves the app, runs level, then bends to its peer.
      const level = targets.length === 2 ? y : 52;
      const start = targets.length === 2 ? 40 + i * 11 : level;
      const end = y === 46 ? level : y - 2;
      attribute(wire, "d", `M16 ${start} L27 ${level} H73 L84 ${end}`);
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
  const runs = demos.map(({ api, moves }) => ({
    api,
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

  /** Shows the API, the peers and the memory cells of a run. */
  function chooseRun(run: (typeof runs)[number]) {
    text(api, run.api);
    scene.toggleAttribute("data-local", !run.peers.length);
    scene.toggleAttribute("data-pair", run.peers.length === 2);
    active = run.peers.map((name) => peers.find((el) => el.dataset.peer === name)!);
    peers.forEach((el) => {
      const i = active.indexOf(el);
      el.hidden = i === -1;
      el.style.top = peerTop(i, active.length === 2) + "%";
    });
    cells.forEach((cell, i) => {
      cell.hidden = !run.fields[i];
      if (!cell.hidden) text(cell.firstElementChild!, run.fields[i]);
    });
  }

  return (index: number, time: number) => {
    const run = runs[index];
    const step = Math.min(run.moves.length - 1, Math.floor(time / moveLength));
    const elapsed = time - step * moveLength;
    const at = eased(elapsed);
    const move = run.moves[step];
    const [action, , field, , failed] = move;
    if (current !== index) {
      current = index;
      chooseRun(run);
    }
    if (previous !== move) {
      previous = move;
      scene.dataset.action = action;
      scene.toggleAttribute("data-row", isRow(action));
      scene.toggleAttribute("data-failed", !!failed);
      targets = destinations(action).map((name) =>
        peerTop(run.peers.indexOf(name), active.length === 2),
      );
      bench.hidden = !!targets.length;
    }
    const remote = targets.length > 0;
    const local = !active.length;
    const pair = active.length === 2;
    const network = networkWorkAt(move, elapsed, targets);
    const pose = remote ? network : localWorkAt(move, elapsed, local, step === 0);
    // The answer lands, and the memory cell takes it, at the commit.
    const commit = remote ? 2.36 : 2.08;
    const ready = elapsed >= commit;
    const bounce = arc(at(commit, 0.54));
    const incoming = action === "push" || action === "announce";
    const busy = remote && elapsed < 1.78 && (incoming || elapsed > 0.82);
    app.toggleAttribute("data-busy", !busy && action !== "execute");
    active.forEach((el, i) => {
      const on = action === "execute" || (busy && targets.includes(peerTop(i, pair)));
      el.toggleAttribute("data-busy", on);
      el.style.transform = `scale(${1 + (on ? 0.1 * pose.impact : 0)})`;
      blinkLights(el, on, time);
    });
    // The mascot rides over the wires when two peers share the stage, above them otherwise.
    const y = targets.length === 2 ? 43 : 29;
    const startX = step === 0 ? pose.x : restingX(run.moves[step - 1], local);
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
    // Each cell shows the last value written to its field, from the commit of the move on.
    const written = step - (ready ? 0 : 1);
    for (const [i, name] of run.fields.entries()) {
      const cell = cells[i];
      const writing = name === field;
      const value = cell.lastElementChild! as HTMLElement;
      const last = run.moves.findLast((candidate, j) => j <= written && candidate[2] === name);
      text(value, last?.[3] ?? "—");
      cell.toggleAttribute("data-write", writing);
      cell.toggleAttribute("data-error", !!last?.[4]);
      value.style.transform = writing
        ? `translateY(${-14 * bounce}%) scale(${1 + 0.08 * bounce})`
        : "";
    }
  };
}
