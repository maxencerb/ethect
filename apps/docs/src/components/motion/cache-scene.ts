import { runs, seconds } from "./cache";

function write(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export function cacheScene(host: HTMLElement) {
  const scene = host.querySelector<HTMLElement>(".cache")!;
  const packet = scene.querySelector<HTMLElement>(".packet")!;
  const clock = scene.querySelector(".ttl span")!;
  const hand = scene.querySelector(".ttl path")!;
  const lines = Array.from(scene.querySelectorAll<HTMLElement>(".read"), (line) => ({
    line,
    source: line.querySelector("b")!,
    answer: line.querySelector(".answer")!,
  }));
  const slots = Array.from(scene.querySelectorAll<HTMLElement>(".slot"), (slot) => ({
    slot,
    value: slot.querySelector("b")!,
  }));

  // Derive the whole frame from time so a seek needs no earlier runs.
  return (_path: number, time: number) => {
    const index = Math.min(Math.floor(time / seconds), runs.length - 1);
    const { sent } = runs[index];
    const elapsed = time - index * seconds;
    const fresh = index === 3;
    const expiring = index === 2;
    const depart = expiring ? 1.8 : 1;
    const arrive = depart + 2;
    const back = elapsed >= arrive;
    const answers = [
      ["42191050n", "39191050n", "40000000n", ""][index],
      "6",
      '"USDC"',
      // USDC/USD has 8 decimals: one dollar is 100000000n.
      ["99985000n", "99985000n", "100002000n", "99998000n"][index],
    ];
    scene.toggleAttribute("data-fresh", fresh);

    lines.forEach(({ line, source, answer }, i) => {
      const remote = sent.includes(i);
      const ready = elapsed >= depart - (remote ? 0.15 : 0.6);
      const from = ready ? (remote ? "Node" : "Memory") : "";
      if (line.dataset.source !== from) {
        if (from) line.dataset.source = from;
        else line.removeAttribute("data-source");
      }
      write(source, from);
      write(answer, ready && (!remote || back) ? answers[i] : "");
    });

    const trip = elapsed - depart;
    packet.hidden = trip < 0 || back;
    if (!packet.hidden) {
      // The single call goes directly to the contract.
      write(
        packet,
        trip >= 1
          ? sent.length === 1
            ? "Answer"
            : "Answers"
          : sent.length === 1
            ? "eth_call"
            : "aggregate3",
      );
      packet.style.left = `${25 + 50 * (1 - Math.abs(1 - trip))}%`;
    }

    const remaining =
      expiring && !back
        ? Math.max(0, Math.ceil(45 * (1 - elapsed)))
        : index === 1 || (fresh && !back)
          ? 45
          : 60;
    write(clock, remaining === 60 ? "1:00" : `0:${String(remaining).padStart(2, "0")}`);
    hand.setAttribute("transform", `rotate(${(60 - remaining) * 6} 10 10)`);
    slots.forEach(({ slot, value }, i) => {
      const price = i === 2;
      const kept = (index > 0 || back) && (!price || remaining > 0);
      const previous = fresh ? "100002000n" : "99985000n";
      slot.toggleAttribute("data-kept", kept);
      const landing = back && sent.includes(i + 1) ? Math.min(1, (elapsed - arrive) / 0.4) : 1;
      slot.style.transform =
        landing < 1 ? `translateY(${-0.45 * Math.sin(Math.PI * landing)}em)` : "";
      write(value, kept ? (price && !back ? previous : answers[i + 1]) : "·");
    });
  };
}
