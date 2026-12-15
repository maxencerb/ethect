/**
 * What the scene painters share: shapes that turn a progress from 0 to 1 into a motion, the
 * timing that turns the time of a frame into such a progress, and the writes that put a sprite
 * on its stage.
 *
 * A painter draws the whole picture from the time alone, on every frame, so these are plain
 * functions: no state, and no Effect. Nothing here may import the Effect runtime either: the
 * landing page loads the examples' painter without it.
 */

/** `value` kept between 0 and 1. */
export const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** Smoothstep: a motion that starts and ends at rest. */
export const ease = (progress: number) => progress * progress * (3 - 2 * progress);

/** Up and back down: 0 at both ends and 1 halfway, the height of a hop. */
export const arc = (progress: number) => Math.sin(Math.PI * progress);

/** Overshoots 1, then settles on it: something popping into place. */
export const spring = (progress: number) =>
  progress >= 1 ? 1 : 1 - Math.exp(-6 * progress) * Math.cos(10 * progress);

/** The value `amount` of the way from `from` to `to`. */
export const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

/** How far `time` is into a motion that starts at `start` and lasts `duration`: 0 before, 1 after. */
export const progress = (time: number, start: number, duration: number) =>
  clamp((time - start) / duration);

/**
 * `progress` for a motion given by its start and end times. The division is by `end - start` as
 * computed, not by a rounded duration, so the frames stay those the times were tuned on.
 */
export const between = (time: number, start: number, end: number) =>
  progress(time, start, end - start);

/** The eased progress, at `time`, of each motion given by its start and duration. */
export const eased = (time: number) => (start: number, duration: number) =>
  ease(progress(time, start, duration));

/** The value of the last cue that started at or before `time`; the first one holds before that. */
export function cue<T>(time: number, cues: ReadonlyArray<readonly [start: number, value: T]>) {
  let value = cues[0][1];
  for (const [start, next] of cues) if (time >= start) value = next;
  return value;
}

type Sprite = ElementCSSInlineStyle;

/**
 * Puts `sprite` at `left`% and `top`% of its stage, turned by `angle` degrees and scaled by
 * `scale`. For a sprite whose stylesheet centers it on that point (`translate: -50% -50%`).
 */
export function place(sprite: Sprite, left: number, top: number, scale = 1, angle = 0) {
  sprite.style.left = `${left}%`;
  sprite.style.top = `${top}%`;
  sprite.style.transform = `rotate(${angle}deg) scale(${scale})`;
}

/**
 * `place` for a sprite whose stylesheet does not center it: the transform does, so it comes
 * first. The sprite can also be stretched: `scaleY` scales it vertically, `scale` horizontally.
 */
export function placeCentered(
  sprite: Sprite,
  left: number,
  top: number,
  scale = 1,
  angle = 0,
  scaleY = scale,
) {
  sprite.style.left = `${left}%`;
  sprite.style.top = `${top}%`;
  sprite.style.transform = `translate(-50%, -50%) rotate(${angle}deg) scale(${scale}, ${scaleY})`;
}

/**
 * Blinks the three lights of a device (`Device.astro`) in turn while it is busy, six steps a
 * second; they rest unlit otherwise.
 */
export function blinkLights(device: HTMLElement, busy: boolean, time: number) {
  for (let light = 0; light < 3; light++)
    device.style.setProperty(
      `--light-${light}`,
      busy && Math.floor(time * 6) % 3 === light ? "var(--edge)" : "var(--white)",
    );
}

/**
 * Shows or hides `sprite`. The browser's `[hidden]` rule applies to HTML elements only, so an
 * SVG sprite gets `data-hidden`, which the scenes' stylesheets hide instead.
 */
export function show(sprite: Element, visible: boolean) {
  sprite.toggleAttribute(sprite instanceof SVGElement ? "data-hidden" : "hidden", !visible);
}
