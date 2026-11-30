import type * as Contract from "../../contract/Contract.ts";
import { todoSync } from "../../internal/todo.ts";
import type { ParseAll } from "./types.ts";

/** A contract from human-readable signatures. */
export const parse: <const Signatures extends ReadonlyArray<string>>(
  signatures: Signatures,
) => Contract.Contract<ParseAll<Signatures>> = () => todoSync("Abi.parse");
