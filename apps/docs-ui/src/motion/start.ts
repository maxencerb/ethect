/**
 * What starts a player once the page has hydrated: loaded on demand by the `Play` mount
 * (`components/motion/Play.ts`), so a page without one never loads the motion code. Each
 * returns how to stop the player.
 */
import { play } from "./playback.ts";
import { portfolioSizes } from "./portfolio.ts";
import { portfolioScene } from "./portfolio-scene.ts";
import { traceScene } from "./trace-scene.ts";

/** An execution trace: its scenes load as the paths need them. */
export const trace = (host: HTMLElement) => play(host, traceScene(host));

/** The portfolio read: picking another size keeps the time, and updates the counts. */
export const portfolio = (host: HTMLElement) => {
  const draw = portfolioScene(host.querySelector<HTMLElement>(".portfolio-scene")!);
  const counts = host.querySelectorAll("[data-total]");
  let active = -1;
  return play(
    host,
    (path, time) => {
      const tokens = portfolioSizes[path]!;
      if (active !== path) {
        active = path;
        counts.forEach((count) => (count.textContent = String(tokens + 1)));
      }
      draw(time, tokens);
    },
    true,
  );
};
