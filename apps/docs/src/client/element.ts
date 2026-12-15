/**
 * Custom elements whose behavior is an Effect program.
 *
 * The element is the island: Astro renders its markup, and the program starts when the element
 * enters the document and is interrupted when it leaves. Everything the program acquires in its
 * Scope (listeners, observers, frame loops, the fibers it forks) is released then.
 */
import { Effect, Fiber, Scheduler, Scope } from "effect";

import { Browser, browser } from "./browser.ts";

/**
 * The programs run on microtasks (`MixedScheduler("sync")`) rather than on the default's
 * MessageChannel tasks: work a frame callback wakes, such as drawing it, then runs before the
 * browser paints that frame instead of a frame later.
 *
 * The browser is provided as a plain service rather than through a Layer and a ManagedRuntime:
 * it has nothing to build, and those two cost 1.7 KB gzipped on every page with a player.
 */
const scheduler = new Scheduler.MixedScheduler("sync");

/** What an element's program may need: the browser, and the element's Scope. */
export type Program = (host: HTMLElement) => Effect.Effect<void, never, Browser | Scope.Scope>;

/** Defines `<name>` to run `program` for as long as each instance is in the document. */
export function define(name: string, program: Program) {
  if (customElements.get(name)) return;
  customElements.define(
    name,
    class extends HTMLElement {
      #fiber?: Fiber.Fiber<never>;

      connectedCallback() {
        this.#fiber = Effect.runFork(
          program(this).pipe(
            Effect.andThen(Effect.never),
            Effect.scoped,
            Effect.provideService(Browser, browser),
          ),
          { scheduler },
        );
      }

      disconnectedCallback() {
        if (this.#fiber) Effect.runFork(Fiber.interrupt(this.#fiber), { scheduler });
        this.#fiber = undefined;
      }
    },
  );
}
