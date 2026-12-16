/**
 * Two sets of options as one, read or send: a key `nearer` sets wins, and a key it leaves
 * `undefined` is not set, so what `further` said holds. One function for both, so that a
 * program that reads and sends ships it once. Options are plain objects: `for in` reads their
 * own keys, and none when `nearer` is `undefined`.
 */
export const merge = <O extends object>(further: object, nearer: O | undefined): O => {
  const merged: Record<string, unknown> = { ...further };
  for (const key in nearer) {
    if (nearer[key] !== undefined) merged[key] = nearer[key];
  }
  return merged as O;
};
