import { Result } from "effect";
import { contractOf } from "../json/contract.ts";
import { type Declared, declared, failing } from "../json/item.ts";
import { read, type Structs, structsOf, texts } from "./signature.ts";
import type * as Contract from "../../contract/Contract.ts";
import type { Checked, ParseAll } from "./types.ts";

/**
 * What a signature declares. One that does not parse declares a definition
 * whose every use fails, when its kind and its name could be read.
 */
const declarationOf = (signature: string, structs: Structs): Declared | undefined =>
  Result.match(read(signature, structs), {
    onSuccess: (item) => (item === undefined ? undefined : declared(item)),
    onFailure: ({ kind, name, message }) =>
      kind === undefined || name === undefined ? undefined : failing(kind, name, message),
  });

/**
 * A contract from human-readable signatures: its functions, events and
 * errors, each as the definition one writes by hand.
 *
 * A struct declared in the list is used by name in the other signatures. A
 * signature that does not parse does not compile, and the message says why.
 * When the program runs, it gives a definition whose every use fails.
 *
 * The contract takes an address, as `Contract.make`'s does: `Pair(PAIR).getReserves()` is a
 * read at `PAIR`, and `Pair.getReserves` the definition.
 */
export const parse = <const Signatures extends ReadonlyArray<string>>(
  signatures: Checked<Signatures> extends Signatures ? Signatures : Checked<Signatures>,
): Contract.At<ParseAll<Signatures>> => {
  const list = texts(signatures);
  const structs = structsOf(list);
  return contractOf(list.flatMap((signature) => declarationOf(signature, structs) ?? [])) as never;
};
