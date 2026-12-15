type Sprite = HTMLElement | SVGSVGElement;

const progress = (time: number, start: number, duration: number) =>
  Math.max(0, Math.min(1, (time - start) / duration));
const ease = (value: number) => value * value * (3 - 2 * value);
const arch = (value: number) => Math.sin(Math.PI * value);

function move(sprite: Sprite, left: number, top: number, scale = 1, angle = 0) {
  sprite.style.left = `${left}%`;
  sprite.style.top = `${top}%`;
  sprite.style.transform = `rotate(${angle}deg) scale(${scale})`;
}

function text(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

function allReads(scene: HTMLElement) {
  const reads = [...scene.querySelectorAll<HTMLElement>(".read")];
  const parcels = scene.querySelectorAll<SVGSVGElement>(".parcel");
  const crate = scene.querySelector<SVGSVGElement>(".crate")!;
  const cargo = crate.querySelectorAll(".cargo");
  const rack = scene.querySelector<SVGSVGElement>(".rack")!;
  const drawers = rack.querySelectorAll("g");
  const node = scene.querySelector(".right")!;
  const wires = scene.querySelectorAll(".wires path");
  const caption = scene.querySelector(".caption")!;

  return (index: number, time: number) => {
    const grouped = index === 0;
    const send = progress(time, 3.1, 1.55);
    const back = progress(time, 6, 1.05);
    const flight = ease(send) - ease(back);
    const seal = ease(progress(time, 1.05, 0.6));
    const size =
      seal -
      ease(progress(time, 4.12, 0.55)) +
      ease(progress(time, 6, 0.38)) -
      ease(progress(time, 7.55, 0.5));
    crate.toggleAttribute("data-hidden", !grouped || size <= 0);
    crate.style.color = time < 6 ? "var(--gold)" : "var(--mint)";
    move(
      crate,
      50 + 31 * flight,
      51 - 5 * (arch(send) + arch(back)),
      size,
      9 * (arch(send) - arch(back)),
    );
    text(node, time < 3 ? "Node" : grouped ? "Multicall3" : "USDC");
    text(
      caption,
      time < 3
        ? time < 1.7
          ? "3 reads · 0 RPC"
          : grouped
            ? "Pack aggregate3"
            : "3 separate payloads"
        : time < 6
          ? grouped
            ? "1 eth_call · 3 reads"
            : "3 × eth_call"
          : time < 7.4
            ? grouped
              ? "1 response · 3 results"
              : "3 responses"
            : grouped
              ? "3 results · same block"
              : "3 results · latest can move",
    );

    let impact = 0;
    reads.forEach((read, row) => {
      const encode = progress(time, 0.22 + row * 0.42, 0.48);
      const decode = progress(time, 7.54 + row * 0.4, 0.49);
      const bytes = encode >= 0.5 && decode < 0.5;
      text(
        read,
        bytes ? read.dataset.selector! : decode >= 0.5 ? read.dataset.result! : read.dataset.name!,
      );
      read.toggleAttribute("data-bytes", bytes);
      read.style.transform = `scaleY(${Math.abs(Math.cos(Math.PI * (encode + decode)))})`;

      const load = progress(time, 1.32 + row * 0.36, 0.84);
      const unload = progress(time, 7.04 + row * 0.39, 0.75);
      const direct = progress(time, 3.1 + row * 0.24, 1.55);
      const reply = progress(time, 6.05 + row * 0.39, 1.74);
      const slot = 31 + 20 * row;
      const transfer = grouped
        ? ease(load) - ease(unload)
        : ease(load) + 2 * ease(direct) - 3 * ease(reply);
      const parcel = parcels[row]!;
      const packed = load === 1 && unload === 0;
      cargo[row]!.toggleAttribute("data-hidden", !packed);
      parcel.toggleAttribute("data-hidden", grouped ? packed : direct === 1 && reply === 0);
      move(
        parcel,
        30 + (grouped ? 20 : 15) * transfer,
        grouped ? slot + (1 - row) * 11 * transfer : slot,
        Math.min(1, load * 4, (1 - (grouped ? unload : reply)) * 4),
        (arch(load) - arch(unload)) * 12,
      );
      const arrival = grouped ? 4.65 + row * 0.39 : 4.65 + row * 0.24;
      drawers[row]!.toggleAttribute("data-on", time >= arrival);
      wires[row]!.toggleAttribute("data-on", (!grouped || row === 1) && time >= 3 && time < 7.5);
      impact = Math.max(impact, arch(progress(time, arrival - 0.1, 0.35)));
    });
    move(rack, 82.5 + impact, 51, 1 + 0.035 * impact);
    return {
      left: 44 + 14 * flight,
      burst: time >= 7 ? 8.38 : 5.19,
      happy: time >= 8.35,
      miss: false,
    };
  };
}

const balances = ["42", "7", "19", "3"];

function batching(scene: HTMLElement) {
  const reader = scene.querySelector<HTMLElement>(".reader")!;
  const cells = [...reader.querySelectorAll<HTMLElement>(".cell")];
  const timer = reader.querySelector<HTMLElement>(".timer")!;
  const gates = [...scene.querySelectorAll<HTMLElement>(".gate")];
  const wires = scene.querySelectorAll(".wires path");
  const packets = [...scene.querySelectorAll<HTMLElement>(".packet")];
  const caption = scene.querySelector(".caption")!;
  const source = scene.querySelector(".left")!;
  const colors = packets.map((packet) => packet.style.getPropertyValue("--ink"));

  return (index: number, time: number) => {
    const single = index === 1;
    const step = Math.min(single ? 2 : 3, Math.floor(time / 3));
    const elapsed = time - step * 3;
    const count = [3, 1, 2, 3, 4][index]!;
    const merge =
      index === 0 ? ease(progress(time, 3.35, 1.05)) - ease(progress(time, 10.1, 1.1)) : 0;
    const split = index === 4 && step === 2 ? ease(progress(elapsed, 0.72, 0.75)) : 0;
    const states = ["", "", ""];
    let message: string;
    let memory = "Reader";
    let burst = -1;
    let used = 0;
    let firstResult = [10.35, 8.3, 10.8][index] ?? Infinity;
    const stagger = 0.21;

    function route(
      tier: number,
      label: string,
      start: number,
      duration: number,
      reply = false,
      color = "var(--gold)",
    ) {
      const part = progress(time, start, duration);
      if (part === 0 || part === 1) return;
      const packet = packets[used++]!;
      packet.hidden = false;
      text(packet, label);
      packet.style.background = color;
      const distance = reply ? 1 - part : part;
      const bend = Math.max(0, Math.min(1, (distance * 34 - 8) / 16));
      move(
        packet,
        31 + distance * 34,
        51 + (tier - 2) * 20 * bend,
        Math.min(1, 6 * part, 6 * (1 - part)),
      );
    }

    function direct(start: number) {
      // Let the last request reach the node before replies use the same path.
      const duration = 0.72;
      const reply = start + (count - 1) * stagger + duration + 0.08;
      firstResult = reply + duration;
      burst = firstResult + (count - 1) * stagger;
      states[2] = time < burst ? "active" : "ok";
      for (let row = 0; row < count; row++) {
        route(3, "ABCD"[row]!, start + row * stagger, duration, false, colors[row]);
        route(3, balances[row]!, reply + row * stagger, duration, true, "var(--mint)");
      }
    }

    switch (index) {
      case 0:
        message = [
          "balanceOf · A + B + A",
          "A + B · 2 unique reads",
          "aggregate3([A, B])",
          "42n · revert · 42n",
        ][step]!;
        if (step >= 2) states[0] = time < 8.1 ? "active" : "ok";
        route(1, "AB", 6.05, 2.05);
        route(1, "42 ×", 9, 1.25, true, "var(--mint)");
        burst = step === 3 ? 11 : 4.2;
        break;
      case 1:
        message = [
          "balanceOf · A only",
          "Bypass Multicall3",
          time < 8 ? "eth_call → A" : "balanceOf → 42n",
        ][step]!;
        if (step === 1) states[2] = "active";
        if (step === 2) {
          states[2] = time < 8.3 ? "active" : "ok";
          route(3, "A", 6, 1.12, false, colors[0]);
          route(3, "42", 7.16, 1.14, true, "var(--mint)");
          burst = 8.3;
        }
        break;
      case 2:
        message = [
          "Block 105 · no code",
          "Skip tier 1 through #105",
          "aggregate3 + runtime code",
          "Remember override support",
        ][step]!;
        memory = time < 3.4 ? "Block 105" : "Skip ≤ 105";
        states[0] = time < 1.35 ? "active" : "miss";
        if (step >= 2) states[1] = time < 8.15 ? "active" : "ok";
        route(1, "AB", 0, 1.35);
        route(1, "0x", 1.35, 1.5, true, "var(--rose)");
        route(2, "+code", 6, 2.15);
        route(2, "42 · 7", 9, 1.8, true, "var(--mint)");
        burst = 10.6;
        break;
      case 3:
        message = [
          "No deployment · supply code",
          "Override ignored · 0x",
          "eth_blockNumber → 105",
          "3 eth_call at #105",
        ][step]!;
        memory = time < 7.55 ? "latest" : "Block 105";
        states[1] = time < 3 ? "active" : "miss";
        route(2, "+code", 0.12, 2.5);
        route(2, "0x", 3, 2.1, true, "var(--rose)");
        if (step === 3) direct(9.2);
        break;
      default:
        message = [
          "4 reads + code · rejected",
          "Probe · getChainId() + code",
          "If accepted · AB and CD",
          "If refused · 4 direct reads",
        ][step]!;
        states[1] = time < 1.4 || step === 1 ? "active" : step === 2 ? "ok" : "miss";
        route(2, "+code", 0, 1.4);
        route(2, "Error", 1.4, 1.45, true, "var(--rose)");
        route(2, "ID?", 3.1, 2.35);
        if (step === 2) {
          memory = "Split 2 + 2";
          route(2, "AB", 7.35, 1.05, false, colors[0]);
          route(2, "CD", 7.92, 1.05, false, colors[2]);
        }
        if (step === 3) {
          memory = "No override";
          direct(9.1);
        }
    }

    text(caption, message);
    text(source, memory);
    timer.style.transform = `scaleX(${index < 2 ? progress(time, 0, 2.9) : 1})`;
    cells.forEach((cell, row) => {
      cell.hidden = row >= count;
      const id = index === 0 && row === 2 ? 0 : row;
      const result = time >= firstResult + (index >= 3 ? row * stagger : 0);
      text(cell, result ? (index === 0 && row === 1 ? "×" : balances[id]!) : "ABCD"[id]!);
      cell.style.background = result
        ? cell.textContent === "×"
          ? "var(--rose)"
          : "var(--mint)"
        : colors[id]!;
      const appear = index === 0 && row ? ease(progress(time, row * 0.65, 0.48)) : 1;
      const position = 50 + (row - (count - 1) / 2) * 22;
      const shifted = row === 1 ? 61 : 39;
      move(
        cell,
        position + (shifted - position) * merge + (row < 2 ? -4 : 4) * split,
        50 - (row === 2 ? 22 * arch(merge) : 0),
        appear * (row === 2 ? 1 - merge : 1),
      );
    });
    gates.forEach((gate, row) => {
      const state = states[row];
      if (gate.dataset.state !== state) gate.dataset.state = state;
      text(
        gate.querySelector("b")!,
        state === "miss" ? "×" : state === "ok" ? "✓" : String(row + 1),
      );
      wires[row]!.toggleAttribute("data-on", state === "active");
    });
    for (const packet of packets.slice(used)) packet.hidden = true;
    const miss = states.includes("miss") && !states.includes("ok") && !states.includes("active");
    return {
      left: 45 + 10 * ease(progress(elapsed, 0, 1.6)) - 10 * ease(progress(elapsed, 1.6, 1.4)),
      burst,
      happy: states.includes("ok"),
      miss,
    };
  };
}

export function batchScene(host: HTMLElement) {
  const scene = host.querySelector<HTMLElement>("[data-batch-scene]")!;
  const draw = scene.dataset.batchScene === "all" ? allReads(scene) : batching(scene);
  const peak = scene.querySelector<SVGSVGElement>(".mascot")!;
  const sparks = scene.querySelector<SVGSVGElement>(".sparks")!;
  return (index: number, time: number) => {
    const { left, burst, happy, miss } = draw(index, time);
    const bounce = arch(progress(time % 3, 0, 0.75));
    move(peak, left, 14 - 1.8 * bounce, 1 + 0.06 * bounce, 8 * bounce);
    peak.style.setProperty("--happy", happy ? "1" : "0");
    peak.style.setProperty("--blink", Math.sin(time * 4) > 0.98 ? "1" : "0");
    peak.style.setProperty("--oh", miss || bounce > 0.5 ? "1" : "0");
    const pulse = progress(time, burst, 0.6);
    sparks.toggleAttribute("data-hidden", pulse === 0 || pulse === 1);
    move(sparks, left, 14, arch(pulse), pulse * 55);
  };
}
