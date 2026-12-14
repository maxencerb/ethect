import type { Actor } from "./trace";

type Step = [actor: Actor, operation: string];

const clamp = (amount: number) => Math.min(1, Math.max(0, amount));
const ease = (amount: number) => amount * amount * (3 - 2 * amount);
const arc = (amount: number) => Math.sin(amount * Math.PI);

function actors(stage: HTMLElement) {
  const stations = [...stage.querySelectorAll<HTMLElement>("[data-station]")];
  const contract = stage.dataset.family === "contract";
  const lists = stage.querySelectorAll<HTMLElement>("[data-local]");
  const traveller = stage.querySelector<HTMLElement>(".traveller")!;
  const peak = traveller.querySelector("svg")!;
  const parcel = stage.querySelector<HTMLElement>(".parcel")!;
  const flash = stage.querySelector<HTMLElement>(".flash")!;
  let visible: HTMLElement[] = [];
  let stops: number[] = [];
  let previousPath: Step[] | undefined;
  let previousStep = -1;

  return (path: Step[], step: number, elapsed: number, index: number) => {
    if (path !== previousPath) {
      previousPath = path;
      previousStep = -1;
      visible = stations.filter((item) => path.some(([actor]) => actor === item.dataset.station));
      stations.forEach((item) => (item.hidden = !visible.includes(item)));
      lists.forEach((list) => (list.hidden = Number(list.dataset.local) !== index));
      stops = path.map(([actor]) => {
        if (visible.length === 1) return 15;
        if (contract) return actor === "Program" ? 14 : 86;
        const position = visible.findIndex((item) => item.dataset.station === actor);
        return ((position + 0.5) * 100) / visible.length;
      });
      stage.dataset.count = String(visible.length);
    }
    if (step !== previousStep) {
      previousStep = step;
      stations.forEach((item) =>
        item.toggleAttribute("data-active", item.dataset.station === path[step][0]),
      );
      lists.forEach((list) => {
        if (list.hidden) return;
        Array.from(list.children).forEach((row, position) =>
          row.toggleAttribute("data-selected", position === step),
        );
      });
    }
    const origin = stops[Math.max(0, step - 1)];
    const target = stops[step];
    const jump = clamp(elapsed / 1.15);
    const glide = ease(jump);
    const lift = arc(jump);
    const squash = arc(clamp((jump - 0.8) * 5)) * 0.17;
    if (!contract) traveller.style.left = `${origin + (target - origin) * glide}%`;
    peak.style.transform = `translateY(${-lift * 40}%) rotate(${Math.sign(target - origin) * lift * 9}deg) scale(${1 + squash},${1 - squash})`;
    const touch = clamp((elapsed - 0.95) / 0.86);
    flash.style.left = `${target}%`;
    flash.style.transform = `translate(-50%, -50%) scale(${0.45 + touch * 0.75})`;
    flash.style.opacity = String(arc(touch));
    if (contract || origin === target) {
      parcel.style.transform = "scale(0)";
      return;
    }
    const travel = ease(clamp((elapsed - 0.18) / 1.2));
    parcel.style.left = `${origin + (target - origin) * travel}%`;
    parcel.style.top = "64%";
    parcel.style.transform = `translate(-50%, -50%) scale(${arc(travel)})`;
  };
}

export function traceScene(host: HTMLElement) {
  const stage = host.querySelector<HTMLElement>("[data-trace-stage]")!;
  const operation = stage.querySelector<HTMLElement>(".operation")!;
  const paths: Step[][] = JSON.parse(stage.dataset.traceStage!);
  const family = stage.dataset.family;
  const draw = family === "actors" || family === "contract" ? actors(stage) : undefined;
  const scene =
    family === "batch"
      ? import("./batch-scene").then(({ batchScene }) => batchScene(host))
      : family === "guide"
        ? import("./guide-scene").then(({ guideScene }) => guideScene(host))
        : family === "contract"
          ? import("./contract-scene").then(({ contractScene }) => contractScene(host))
          : undefined;
  let paint: ((index: number, time: number) => void) | undefined;
  let lastIndex = 0;
  let lastTime = 0;
  scene?.then((render) => {
    if (!host.isConnected) return;
    paint = render;
    paint(lastIndex, lastTime);
  });
  return (index: number, time: number) => {
    const path = paths[index];
    const step = Math.min(path.length - 1, Math.floor(time / 3));
    const text = path[step][1];
    if (operation.textContent !== text) operation.textContent = text;
    draw?.(path, step, time - step * 3, index);
    lastIndex = index;
    lastTime = time;
    paint?.(index, time);
  };
}
