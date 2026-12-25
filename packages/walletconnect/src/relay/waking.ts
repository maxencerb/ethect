/**
 * What tells a program in a browser that it may have been away: the network is back, or the page is
 * in front again after a time behind, or after the machine slept. And that it is about to be: the
 * browser stops a page nobody looks at, or keeps it whole for when somebody comes back to it.
 * A program on a server is told nothing, and never needs it.
 */
import { Effect, type Scope } from "effect";

/** Whether the timers of this program run on time: those of a page that is not in front do not. */
export const isInFront = (): boolean =>
  (globalThis.document as Document | undefined)?.visibilityState !== "hidden";

/**
 * Runs `network` when the network is lost or back, and `inFront` when the page is. It runs `asleep` right
 * before the page is stopped, where nothing that waits would run any more, and `awake` when the
 * page goes on. Until the scope closes.
 */
export const listen = (on: {
  readonly network?: () => void;
  readonly inFront?: () => void;
  readonly asleep: () => void;
  readonly awake: () => void;
}): Effect.Effect<void, never, Scope.Scope> => {
  const seen = () => {
    if (isInFront()) on.inFront?.();
  };
  const page = globalThis.document as Document | undefined;
  const targets = [
    [globalThis, "online", on.network],
    [globalThis, "offline", on.network],
    [page, "visibilitychange", seen],
    [page, "freeze", on.asleep],
    [page, "resume", on.awake],
    [globalThis, "pagehide", on.asleep],
    [globalThis, "pageshow", on.awake],
  ] as const;
  return Effect.forEach(
    targets,
    ([target, event, listener]) =>
      typeof target?.addEventListener !== "function" || listener === undefined
        ? Effect.void
        : Effect.acquireRelease(
            Effect.sync(() => target.addEventListener(event, listener)),
            () => Effect.sync(() => target.removeEventListener(event, listener)),
          ),
    { discard: true },
  );
};
