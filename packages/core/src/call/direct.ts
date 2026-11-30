import { todo } from "../internal/todo.ts";
import type { Reader } from "./Reader.ts";

/** One `eth_call` per read. */
export const direct: Reader = { call: () => todo("Call.direct") };
