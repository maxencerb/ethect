import { direct } from "../direct.ts";
import type { Reader } from "../Reader.ts";

/** The reader a program gets when it provides none: one `eth_call` per read, until reads are batched. */
export const reader: Reader = direct;
