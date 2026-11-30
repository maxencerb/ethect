import type * as Contract from "../../contract/Contract.ts";
import { todoSync } from "../../internal/todo.ts";
import type { FromJson } from "./types.ts";

/** A contract from a JSON ABI, typed when it is declared `as const`. */
export const fromJson: <const Json extends ReadonlyArray<unknown>>(
  abi: Json,
) => Contract.Contract<FromJson<Json>> = () => todoSync("Abi.fromJson");
