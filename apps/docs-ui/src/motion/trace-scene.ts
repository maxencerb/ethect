export function traceScene(host: HTMLElement) {
  const stage = host.querySelector<HTMLElement>("[data-trace-stage]")!;
  const operation = stage.querySelector<HTMLElement>(".operation");
  const operations: string[][] = JSON.parse(stage.dataset.operations ?? "[]");
  const family = stage.dataset.family;
  const demo = stage.querySelector<HTMLElement>("[data-demo]");
  const exchange = stage.querySelector<HTMLElement>("[data-exchange]");
  const guide = stage.querySelector<HTMLElement>("[data-guide]");
  const example = stage.querySelector<HTMLElement>("[data-example]");
  const scenes = [
    demo && import("./demo-scene.ts").then(({ demoScene }) => demoScene(demo)),
    example &&
      import("./example-motion.ts").then(({ animateExample }) => {
        const render = animateExample(example.querySelector("svg")!);
        return (index: number, time: number) => {
          example.hidden = index !== Number(example.dataset.example);
          if (!example.hidden) render(time);
        };
      }),
    family === "batch" && import("./batch-scene.ts").then(({ batchScene }) => batchScene(host)),
    guide && import("./guide-scene.ts").then(({ guideScene }) => guideScene(host)),
    exchange && import("./exchange-scene.ts").then(({ exchangeScene }) => exchangeScene(exchange)),
  ];
  const painters: ((index: number, time: number) => void)[] = [];
  let lastIndex = 0;
  let lastTime = 0;
  for (const scene of scenes)
    if (scene)
      void scene.then((render) => {
        if (!host.isConnected) return;
        painters.push(render);
        render(lastIndex, lastTime);
      });
  return (index: number, time: number) => {
    if (operation) {
      const path = operations[index]!;
      const text = path[Math.min(path.length - 1, Math.floor(time / 3))]!;
      if (operation.textContent !== text) operation.textContent = text;
    }
    lastIndex = index;
    lastTime = time;
    for (const paint of painters) paint(index, time);
  };
}
