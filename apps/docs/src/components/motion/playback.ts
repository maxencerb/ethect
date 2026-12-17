import { createTimeline } from "./timeline";

export const timestamp = (time: number) =>
  `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;

type Draw = (path: number, time: number) => void;

export function registerPlayer(
  name: string,
  scene: (host: HTMLElement) => Draw,
  preserveTime = false,
) {
  class Playback extends HTMLElement {
    dispose?: () => void;

    connectedCallback() {
      this.dispose = mount(this, scene(this), preserveTime);
    }

    disconnectedCallback() {
      this.dispose?.();
    }
  }
  customElements.define(name, Playback);
}

function mount(host: HTMLElement, draw: Draw, preserveTime: boolean) {
  const life = new AbortController();
  const options = { signal: life.signal };
  const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const inline = find(".inline-player");
  const player = find(".player");
  const controls = find(".player > .controls");
  const control = (selector: string) => controls.querySelector<HTMLElement>(selector)!;
  const dialog = host.querySelector("dialog")!;
  const expand = control("[data-expand]");
  const toggle = control("[data-play]");
  const previous = control("[data-previous]");
  const next = control("[data-next]");
  const seek = controls.querySelector("input")!;
  const rail = control(".rail");
  const elapsed = control("[data-time]");
  const total = control("[data-duration]");
  const rate = controls.querySelector("select")!;
  const choices = player.querySelectorAll<HTMLButtonElement>(":scope > .choices [data-case]");
  const summaries = player.querySelectorAll(".summaries p");
  const ticks = rail.querySelectorAll("span");
  const tracks = [...player.querySelectorAll<HTMLElement>(":scope > .tracks .steps")].map(
    (group, path) => {
      const captions = player.querySelectorAll<HTMLElement>(
        `:scope > .caption > [data-path="${path}"]`,
      );
      const stages = [...group.querySelectorAll("button")].map((button, index) => ({
        button,
        name: button.querySelector("span")!.textContent,
        start: Number(button.dataset.start),
        caption: captions[index],
      }));
      return { path, group, stages, duration: Number(group.dataset.length) };
    },
  );
  let track = tracks.find(({ group }) => group.getAttribute("aria-hidden") === "false")!;
  let active = -1;
  let replayEnd: number | undefined;

  function render(time: number, playing: boolean) {
    const { path, stages, duration } = track;
    const frame = time === replayEnd && time < duration ? time - 0.001 : time;
    const current = stages.findLastIndex(({ start }) => start <= frame);
    draw(path, frame);
    if (active !== current) {
      active = current;
      stages.forEach(({ button, caption }, index) => {
        button.setAttribute("aria-pressed", String(index === current));
        caption.setAttribute("aria-hidden", String(index !== current));
      });
      previous.setAttribute("aria-disabled", String(current === 0));
      next.setAttribute("aria-disabled", String(current === stages.length - 1));
    }
    const label = playing ? "Pause" : time === duration ? "Replay" : "Play";
    if (toggle.dataset.play !== label) {
      toggle.dataset.play = label;
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
    }
    const stamp = timestamp(time);
    if (elapsed.textContent !== stamp) elapsed.textContent = stamp;
    rail.style.setProperty("--progress", `${(time / duration) * 100}%`);
    const value = Math.floor(time * 10) / 10;
    if (seek.valueAsNumber !== value) seek.valueAsNumber = value;
    const text = `${stages[current].name}, ${value} of ${duration} seconds`;
    if (seek.getAttribute("aria-valuetext") !== text) seek.setAttribute("aria-valuetext", text);
  }

  let clock = createTimeline(player, track.duration, render);
  if (host.hasAttribute("data-autoplay")) {
    // It starts once it reaches the top half of the screen. Its captions stay silent until the
    // reader uses the player: a screen reader still reading the text above hears nothing.
    const caption = player.querySelector<HTMLElement>(":scope > .caption")!;
    const start = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        start.disconnect();
        clock.play();
      },
      { rootMargin: "0px 0px -50% 0px" },
    );
    start.observe(player);
    const engage = () => {
      start.disconnect();
      caption.setAttribute("aria-live", "polite");
    };
    player.addEventListener("pointerdown", engage, { ...options, once: true });
    player.addEventListener("keydown", engage, { ...options, once: true });
    life.signal.addEventListener("abort", () => start.disconnect());
  }
  function jump(time: number) {
    replayEnd = undefined;
    clock.seek(time);
  }
  function select(index: number) {
    if (!track.stages[index]) return;
    // Keep the caption and illustration together when stepping through a trace.
    // The first frame often still shows the previous stage’s result.
    replayEnd = track.stages[index + 1]?.start ?? track.duration;
    clock.seek(track.stages[index].start);
    clock.play(replayEnd);
  }
  choices.forEach((button, path) => {
    button.addEventListener(
      "click",
      () => {
        if (path === track.path) return;
        choices[track.path].setAttribute("aria-pressed", "false");
        ticks[track.path].hidden = true;
        summaries[track.path]?.setAttribute("aria-hidden", "true");
        track.group.setAttribute("aria-hidden", "true");
        track.stages[active].button.setAttribute("aria-pressed", "false");
        track.stages[active].caption.setAttribute("aria-hidden", "true");
        track = tracks[path];
        active = -1;
        button.setAttribute("aria-pressed", "true");
        ticks[path].hidden = false;
        summaries[path]?.setAttribute("aria-hidden", "false");
        track.group.setAttribute("aria-hidden", "false");
        if (preserveTime) return render(clock.time, clock.playing);
        const resume = clock.playing;
        clock.destroy();
        replayEnd = undefined;
        seek.max = String(track.duration);
        total.textContent = timestamp(track.duration);
        clock = createTimeline(player, track.duration, render);
        clock.setSpeed(Number(rate.value));
        if (resume) clock.play();
      },
      options,
    );
  });
  tracks.forEach(({ stages }) => {
    stages.forEach(({ button }, index) => {
      button.addEventListener("click", () => select(index), options);
    });
  });
  previous.addEventListener("click", () => select(active - 1), options);
  next.addEventListener("click", () => select(active + 1), options);
  seek.addEventListener("pointerdown", () => clock.pause(), options);
  seek.addEventListener("input", () => jump(seek.valueAsNumber), options);
  rate.addEventListener("change", () => clock.setSpeed(Number(rate.value)), options);
  toggle.addEventListener(
    "click",
    () => {
      if (clock.playing) return clock.pause();
      if (clock.time === replayEnd) replayEnd = undefined;
      clock.play(replayEnd);
    },
    options,
  );
  control("[data-repeat]").addEventListener("click", () => select(active), options);
  control("[data-restart]").addEventListener(
    "click",
    () => {
      jump(0);
      clock.play();
    },
    options,
  );

  function setExpanded(expanded: boolean) {
    const label = expanded ? "Close player" : "Expand player";
    expand.setAttribute("aria-label", label);
    expand.title = label;
    expand.focus({ preventScroll: !expanded });
  }
  expand.addEventListener(
    "click",
    () => {
      if (dialog.open) return dialog.close();
      inline.style.height = `${player.offsetHeight}px`;
      dialog.append(player);
      dialog.showModal();
      setExpanded(true);
    },
    options,
  );
  dialog.addEventListener(
    "close",
    () => {
      inline.append(player);
      inline.style.removeProperty("height");
      setExpanded(false);
    },
    options,
  );

  return () => {
    life.abort();
    clock.destroy();
  };
}
