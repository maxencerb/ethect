/**
 * Bytes after the calldata of a call, which its contract does not read: how a transaction says
 * which app it came from (ERC-8021, the Builder Codes of Base).
 *
 * ```text
 * the calldata | "bc_b7k3p9da" | 0b, its length | 00, the schema | 8021 eight times
 * ```
 */
import { Effect } from "effect";
import type * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { abiError } from "../internal/abiError.ts";
import * as Hex from "../primitives/Hex.ts";
import type { Call } from "./Call.ts";

/** What ends the suffix of ERC-8021. */
const MARKER = "80218021802180218021802180218021";

/** The bytes after these. The same codes twice in a row are written once. */
export const after = (data: Hex.Hex, bytes: Hex.Hex): Hex.Hex => {
  const more = bytes.slice(2);
  return more.endsWith(MARKER) && data.endsWith(more) ? data : `${data}${more}`;
};

/** The same object, of the same kind, with these fields. */
const having = <T extends object>(of: T, fields: object): T =>
  Object.assign(Object.create(Object.getPrototypeOf(of)), of, fields);

/**
 * Puts bytes after the calldata of a call: `usdc.transfer(to, n).pipe(Call.suffix(code), Tx.send)`.
 * What it returns and what it reverts with are as they were. Ether alone gets data, these bytes.
 * A deployment is left as it is, one through the factory too: what follows its code is read by its
 * constructor, and is part of its address.
 */
export const suffix =
  (bytes: Hex.Hex) =>
  <C extends Call<any, any, any>>(call: C): C => {
    const data: Fn.Data<any, any, any, any> | Hex.Hex = call.data ?? "0x";
    if (call.to === undefined || (typeof data === "object" && "bytecode" in data)) return call;
    return having(call, {
      data:
        typeof data === "string"
          ? after(data, bytes)
          : having(data, { suffix: after(data.suffix ?? "0x", bytes) }),
    });
  };

/** Printable ASCII, and no comma: that is what stands between two codes. */
const CODE = /^[ -+\--~]+$/;

/**
 * Writes the suffix that says which app a transaction came from: its builder codes, as Base calls
 * them (ERC-8021, schema 0). For `Call.suffix`, or for the `dataSuffix` capability of a wallet.
 */
export const attribution = (codes: ReadonlyArray<string>): Effect.Effect<Hex.Hex, AbiError> => {
  const text = codes.join(",");
  if (codes.length === 0 || text.length > 255 || !codes.every((code) => CODE.test(code))) {
    return Effect.fail(
      abiError(
        "InvalidValue",
        `Expected codes of printable ASCII with no comma, 255 characters in all at most, got ${JSON.stringify(codes)}`,
      ),
    );
  }
  const length = text.length.toString(16).padStart(2, "0");
  const bytes: Hex.Hex = `${Hex.fromUtf8(text)}${length}00${MARKER}`;
  return Effect.succeed(bytes);
};
