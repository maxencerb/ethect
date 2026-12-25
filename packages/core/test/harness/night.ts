/**
 * Day and night. `vp test` is the day: a test of many generated cases runs a few of them, enough
 * for the common faults. `vp run test:night` runs every test with all its cases.
 */

/** Whether every case runs. A test that is only worth it then is `it.runIf(isNight)(…)`. */
export const isNight = process.env["NIGHT"] !== undefined;

/** How many cases a test runs: `cases({ day: 25, night: 1_000 })`. */
export const cases = ({ day, night }: { readonly day: number; readonly night: number }): number =>
  isNight ? night : day;
