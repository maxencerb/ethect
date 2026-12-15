/**
 * What a program in the page reads from the browser, as streams: animation frames, whether the
 * page and an element are seen, and the reduced-motion setting.
 *
 * Each stream starts the browser API when a program reads it and stops it when the program
 * stops, so a player off screen holds no frame loop and a removed one holds no observer. Tests
 * provide their own `Browser` and drive time by hand.
 */
import { Context, Effect, Queue, Stream } from "effect";

export class Browser extends Context.Service<
  Browser,
  {
    /** One value per animation frame: the seconds since the previous one, or since the start. */
    readonly frames: Stream.Stream<number>;
    /** Whether the user asked for reduced motion: the current value, then each change. */
    readonly reducedMotion: Stream.Stream<boolean>;
    /** Whether the page is visible (not a background tab): the current value, then each change. */
    readonly pageVisible: Stream.Stream<boolean>;
    /**
     * Whether `element` is in the viewport: once observed, then each change. With a `threshold`,
     * whether at least that fraction of it is; without, whether any part is.
     */
    readonly onScreen: (element: Element, threshold?: number) => Stream.Stream<boolean>;
  }
>()("docs/Browser") {}

/** A stream of what `start` emits, for as long as it is read; `start` returns how to stop. */
export const observe = <A>(start: (emit: (value: A) => void) => () => void): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => start((value) => Queue.offerUnsafe(queue, value))),
      (stop) => Effect.sync(stop),
    ),
  );

const frames = observe<number>((emit) => {
  let previous = performance.now();
  let frame = requestAnimationFrame(function tick(now) {
    emit(Math.max(0, now - previous) / 1000);
    previous = now;
    frame = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(frame);
});

const media = (query: string) =>
  observe<boolean>((emit) => {
    const list = matchMedia(query);
    const change = () => emit(list.matches);
    change();
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  });

const pageVisible = observe<boolean>((emit) => {
  const change = () => emit(!document.hidden);
  change();
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
});

const onScreen = (element: Element, threshold = 0) =>
  observe<boolean>((emit) => {
    const observer = new IntersectionObserver(
      ([entry]) => emit(threshold ? entry.intersectionRatio >= threshold : entry.isIntersecting),
      { threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  });

/** The real browser. */
export const browser: Browser["Service"] = {
  frames,
  reducedMotion: media("(prefers-reduced-motion: reduce)"),
  pageVisible,
  onScreen,
};
