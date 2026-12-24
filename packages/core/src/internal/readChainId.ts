import { Option } from "effect";

/** A chain id written in decimal digits, up to the largest integer a number holds exactly. */
export const readChainId = (text: string): Option.Option<number> =>
  /^[0-9]+$/.test(text) && Number(text) <= Number.MAX_SAFE_INTEGER
    ? Option.some(Number(text))
    : Option.none();
