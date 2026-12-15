/**
 * The landing page's examples (`components/landing/Runs.ts`): the scene of the tab picked
 * plays with its cues, and lights the line of the program each cue is about. The tabs, the
 * copy buttons and the steps are the page's own state; this draws, and nothing else.
 *
 * The first scene waits until a third of it is on screen. A tab picked later plays from the
 * start; the one left pauses.
 */
import { animateExample } from "./example-motion.ts";
import { createTimeline } from "./timeline.ts";

type Clock = ReturnType<typeof createTimeline>;

/** Plays one panel's scene, its cues and its lit line. */
function player(panel: HTMLElement): Clock {
  const player = panel.querySelector<HTMLElement>(".player")!;
  const draw = animateExample(player.querySelector<SVGSVGElement>(".example-scene")!);
  const toggle = player.querySelector<HTMLButtonElement>("[data-action]")!;
  const replay = player.querySelector<HTMLButtonElement>("[data-replay]")!;
  const duration = Number(panel.dataset.duration);
  const cues = [...player.querySelectorAll<HTMLElement>("[data-at]")];
  const times = cues.map((item) => Number(item.dataset.at));
  const lines = panel.querySelectorAll("pre .line");
  let current = -1;

  const clock = createTimeline(player, duration, (time, playing) => {
    draw(time);
    const cue = times.findLastIndex((at) => time >= at);
    if (current !== cue) {
      cues.forEach((item, i) => item.setAttribute("aria-hidden", String(i !== cue)));
      const lit = Number(cues[cue]?.dataset.line);
      lines.forEach((line, i) => line.toggleAttribute("data-current", i + 1 === lit));
      current = cue;
    }
    const action = playing ? "Pause" : "Play";
    if (toggle.dataset.action !== action) {
      toggle.dataset.action = action;
      toggle.title = action;
      toggle.setAttribute("aria-label", action);
    }
    player.style.setProperty("--progress", String(time / duration));
  });
  toggle.addEventListener("click", () => (clock.playing ? clock.pause() : clock.play()));
  replay.addEventListener("click", () => {
    clock.seek(0);
    clock.play();
  });
  return clock;
}

/** Shows the scene of panel `index`: `select` it, and `stop` when the page goes. */
export function examples(root: HTMLElement) {
  const panels = [...root.querySelectorAll<HTMLElement>("[role='tabpanel']")];
  const clocks = new Map<number, Clock>();
  let active = -1;
  let seen = false;

  const start = (index: number) => {
    const known = clocks.get(index);
    if (known !== undefined) {
      known.seek(0);
      return known.play();
    }
    const clock = player(panels[index]!);
    clocks.set(index, clock);
    clock.play();
  };

  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry === undefined || entry.intersectionRatio < 0.35) return;
      observer.disconnect();
      seen = true;
      start(active);
    },
    { threshold: 0.35 },
  );

  return {
    select(index: number) {
      if (active === index) return;
      clocks.get(active)?.pause();
      active = index;
      if (seen) return start(index);
      observer.disconnect();
      observer.observe(panels[index]!.querySelector(".player")!);
    },
    stop() {
      observer.disconnect();
      clocks.forEach((clock) => clock.destroy());
    },
  };
}
