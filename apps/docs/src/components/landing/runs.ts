/**
 * The interactive examples of the landing (`Runs.astro`): a Model of the tabs, the Messages that
 * change it and a pure `update`, and what each example shows at a time. The DOM side is the
 * component's script.
 *
 * One tab is selected. Its example plays once the figure has started: when the selected panel is
 * first seen, or as soon as the reader chooses a tab. Each example has its own `Clock`, which the
 * script creates the first time its tab plays; leaving the tab pauses it and coming back plays it
 * from the start.
 */
import { Data } from "effect";

export interface Model {
  /** The selected tab. */
  readonly tab: number;
  /** Whether the examples play: the selected panel was seen, or a tab was chosen. */
  readonly started: boolean;
}

export type Message = Data.TaggedEnum<{
  /** A tab was chosen, by a click or a key. */
  Select: { readonly tab: number };
  /** Enough of the selected panel's player is on screen. */
  Seen: {};
}>;
export const Message = Data.taggedEnum<Message>();

export const init = (tab: number): Model => ({ tab, started: false });

export const update = (model: Model, message: Message): Model =>
  Message.$match(message, {
    Select: ({ tab }) => (tab === model.tab ? model : { tab, started: true }),
    Seen: () => (model.started ? model : { ...model, started: true }),
  });

/** The tab whose example plays, if any. */
export const playing = (model: Model): number | undefined =>
  model.started ? model.tab : undefined;

/**
 * The tab that `key` moves to from `tab`, among `count` tabs: Left and Right wrap around, Home
 * and End go to the ends. When the tabs wrap in two columns, Up and Down move between the rows,
 * and also wrap around.
 */
export const keyed = (
  key: string,
  tab: number,
  count: number,
  wrapped: boolean,
): number | undefined => {
  switch (key) {
    case "ArrowLeft":
      return (tab + count - 1) % count;
    case "ArrowRight":
      return (tab + 1) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowUp":
      return !wrapped ? undefined : tab >= 2 ? tab - 2 : count - 1;
    case "ArrowDown":
      return !wrapped ? undefined : tab === count - 1 ? 0 : Math.min(tab + 2, count - 1);
  }
};

/** The cue shown at `time`: the last one that started, given the times they start at. */
export const cue = (starts: ReadonlyArray<number>, time: number): number =>
  starts.findLastIndex((at) => time >= at);
