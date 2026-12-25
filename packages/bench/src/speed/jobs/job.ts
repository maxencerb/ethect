/** One job of the speed table: the same work, done by each library. */
export interface Job {
  /** As a person says it. */
  readonly title: string;
  /**
   * What each library does. One run is one sample, of `per` operations: a run that takes less
   * than a microsecond is measured with its loop.
   */
  readonly contenders: Readonly<Record<string, () => unknown>>;
  /** The result of a run as text. Two libraries that do not give the same are not timed. */
  readonly same: (result: any) => string;
  /** How many operations a run makes. Default 1. */
  readonly per?: number;
}

/** Runs `once` a number of times, and gives what the last gave. */
export const times = (count: number, once: () => unknown) => (): unknown => {
  let result: unknown;
  for (let index = 0; index < count; index++) result = once();
  return result;
};

export const text = (value: unknown): string =>
  JSON.stringify(value, (_, each) => (typeof each === "bigint" ? String(each) : each));

/** The nth value of a kind: spread over its bytes, and the same in every run. */
export const word = (index: number): `0x${string}` =>
  `0x${((BigInt(index + 1) * 0x9e3779b97f4a7c15f39cc0605cedc8341082276bf3a27251f86c6a11d0c18e95n) % 2n ** 256n).toString(16).padStart(64, "0")}`;
export const address = (index: number): `0x${string}` => `0x${word(index).slice(26)}`;
