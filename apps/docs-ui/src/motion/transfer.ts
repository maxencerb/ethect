/**
 * The hero's transfer (`components/landing/Transfer.ts`): the four steps fill one after the
 * other, the line the step runs is lit, and the mascot acts each one out (CSS, keyed on
 * `data-phase`). Replay shows unless the reader asked for reduced motion.
 *
 * Returns how to stop it.
 */
import { createTimeline } from "./timeline.ts";

/** When the receipt comes back, after the last step. */
const RECEIPT = 4.95;

export function transfer(host: HTMLElement): () => void {
  const replay = host.querySelector<HTMLButtonElement>(".replay")!;
  const result = host.querySelector<HTMLElement>("[data-result]")!;
  const steps = [...host.querySelectorAll<HTMLElement>("li")].map((item) => ({
    item,
    status: item.dataset.status!,
    at: Number(item.dataset.at),
  }));
  const finished = result.textContent;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const life = new AbortController();
  let phase = -1;
  const timeline = createTimeline(host, RECEIPT + 0.7, (time) => {
    const next = time >= RECEIPT ? steps.length : steps.findLastIndex((step) => time >= step.at);
    const step = steps[next];
    if (step !== undefined) {
      const end = steps[next + 1]?.at ?? RECEIPT;
      step.item.style.setProperty("--fill", `${(100 * (time - step.at)) / (end - step.at)}%`);
    }
    if (phase === next) return;
    phase = next;
    host.dataset.phase = steps[phase]?.item.textContent ?? "Done";
    host.toggleAttribute("data-landed", phase === steps.length);
    result.textContent = steps[phase]?.status ?? finished;
    steps.forEach(({ item }, index) => {
      item.toggleAttribute("data-active", index === phase);
      if (index !== phase) item.style.setProperty("--fill", index < phase ? "100%" : "0%");
    });
  });

  const configure = () => (replay.hidden = reduced.matches);
  configure();
  reduced.addEventListener("change", configure, { signal: life.signal });
  replay.addEventListener(
    "click",
    () => {
      timeline.seek(0);
      timeline.play();
    },
    { signal: life.signal },
  );
  timeline.play();
  return () => {
    life.abort();
    timeline.destroy();
  };
}
