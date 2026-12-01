/**
 * How a built-in contract is extended: with signatures, read as `Abi.parse`
 * reads them, or with a contract.
 *
 * It holds the reader of signatures, which a contract's own `extend` does not:
 * a program that does not extend a built-in contract does not ship it.
 */
import { parse } from "../../abi/parse/abi.ts";
import type { Checked, ParseAll } from "../../abi/parse/types.ts";
import type * as Contract from "../../contract/Contract.ts";

/** The `extend` of the module of a built-in contract. */
export const extending =
  <Fns, Evs, Errs>(
    contract: Contract.Contract<Fns, Evs, Errs>,
  ): {
    <const Signatures extends ReadonlyArray<string>>(
      signatures: Checked<Signatures> extends Signatures ? Signatures : Checked<Signatures>,
    ): Contract.Extended<Contract.Contract<Fns, Evs, Errs>, ParseAll<Signatures>>;
    <More extends Contract.Contract<any, any, any>>(
      more: More,
    ): Contract.Extended<Contract.Contract<Fns, Evs, Errs>, More>;
  } =>
  (more: ReadonlyArray<string> | Contract.Contract<any, any, any>) =>
    contract.extend(Array.isArray(more) ? parse(more as never) : (more as never)) as never;
