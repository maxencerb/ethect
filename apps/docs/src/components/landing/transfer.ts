/**
 * The simulated transfer under the hero's code (`Transfer.astro`): four steps, then the receipt.
 *
 * Its whole state is a `Clock`: what the figure shows at a time (the step running, its status
 * line, how full each step's bar is) is `frame(time)`, a pure function the script renders. The
 * steps are here rather than in the markup so that the component and its script share them.
 */
export interface Step {
  readonly name: string;
  /** The status line while the step runs. */
  readonly status: string;
  /** When the step starts, in seconds. */
  readonly at: number;
}

export const steps: ReadonlyArray<Step> = [
  { name: "Prepare", status: "Encoding transfer…", at: 0 },
  { name: "Sign", status: "Signing transaction…", at: 1.15 },
  { name: "Send", status: "Sending signed bytes…", at: 2.2 },
  { name: "Receipt", status: "Waiting for a block…", at: 3.25 },
];

/** When the receipt is back: the last bar is full and the figure lands. */
export const receipt = 4.95;

/** The landing holds a moment before the clock stops, so it plays as a celebration. */
export const duration = receipt + 0.7;

/** The status line once the receipt is back, which is also what the page shows without script. */
export const done = "✓ Receipt returned";

export interface Frame {
  /** The step running: an index of `steps`, or `steps.length` once landed. */
  readonly phase: number;
  /** The step's name, or `Done` once landed. */
  readonly name: string;
  readonly status: string;
  readonly landed: boolean;
  /** How full each step's bar is, in percent. */
  readonly fills: ReadonlyArray<number>;
}

/** What the figure shows at `time`. */
export const frame = (time: number): Frame => {
  const phase = time >= receipt ? steps.length : steps.findLastIndex(({ at }) => time >= at);
  return {
    phase,
    name: steps[phase]?.name ?? "Done",
    status: steps[phase]?.status ?? done,
    landed: phase === steps.length,
    fills: steps.map(({ at }, index) => {
      if (index !== phase) return index < phase ? 100 : 0;
      const end = steps[index + 1]?.at ?? receipt;
      return (100 * (time - at)) / (end - at);
    }),
  };
};
