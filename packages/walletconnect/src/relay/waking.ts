/**
 * What tells a program in a browser that it may have been away: the network is back, or the page is
 * in front again after a time behind, or after the machine slept. A program on a server is told
 * nothing, and never needs it.
 */
import { Effect, type Scope } from "effect";

/** Whether the timers of this program run on time: those of a page that is not in front do not. */
export const isInFront = (): boolean =>
  (globalThis.document as Document | undefined)?.visibilityState !== "hidden";

/**
 * Runs `online` when the network is back, and `inFront` when the page is, until the scope closes.
 */
export const listen = (on: {
  readonly online: () => void;
  readonly inFront: () => void;
}): Effect.Effect<void, never, Scope.Scope> => {
  const seen = () => {
    if (isInFront()) on.inFront();
  };
  const targets = [
    [globalThis, "online", on.online],
    [globalThis.document as Document | undefined, "visibilitychange", seen],
  ] as const;
  return Effect.forEach(
    targets,
    ([target, event, listener]) =>
      typeof target?.addEventListener !== "function"
        ? Effect.void
        : Effect.acquireRelease(
            Effect.sync(() => target.addEventListener(event, listener)),
            () => Effect.sync(() => target.removeEventListener(event, listener)),
          ),
    { discard: true },
  );
};
