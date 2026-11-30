import { todoSync } from "../../internal/todo.ts";
import type { ParseFn } from "./types.ts";

/** A function from its human-readable signature. */
export const parse: <const S extends string>(signature: S) => ParseFn<S> = () =>
  todoSync("Fn.parse");
