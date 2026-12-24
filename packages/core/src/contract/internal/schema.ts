/**
 * The Schema of an error class: a custom error, or one of the package's. No error class is a
 * Schema: its Schema is built when it is asked for, then kept, and a program that never asks
 * ships none.
 */
import { Predicate, Schema } from "effect";
import { BlobError } from "../../blob/errors.ts";
import { DelegationSkipped } from "../../delegation/errors.ts";
import { EnsError } from "../../internal/ensError.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { CodecError } from "../../errors/CodecError.ts";
import { RpcError } from "../../errors/RpcError.ts";
import * as Errors from "../../errors/schemas.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { ofClass, type Tagged } from "../../internal/errorSchema.ts";
import { SafeAppError } from "../../internal/safeAppError.ts";
import { SafeError, SafeQueueError } from "../../internal/safeError.ts";
import { SignerError, SignerRejected } from "../../signer/errors.ts";
import { PermitDeadlineError, PermitUnsupported } from "../../standards/internal/unsupported.ts";
import { TransportUnknownChain } from "../../transport/unknownChain.ts";
import {
  TxDropped,
  TxLost,
  TxNoContract,
  TxPartial,
  TxReverted,
  TxUnexplained,
  TxUnsupported,
} from "../../tx/errors.ts";
import * as Tx from "../../tx/schemas.ts";
import type * as Err from "../Err.ts";
import * as Revert from "../Revert.ts";
import { definitionOf } from "./error.ts";
import * as Known from "./known.ts";
import { written } from "./written.ts";

/** An error class `Err.schema` gives the Schema of: one `Err.make` built, or one of the package's. */
export type Schemable =
  | Err.Declared<any>
  | typeof AbiError
  | typeof Revert.Reason
  | typeof Revert.Panic
  | typeof Revert.Unknown
  | typeof SignerError
  | typeof SignerRejected
  | typeof DelegationSkipped
  | typeof BlobError
  | typeof RpcError
  | typeof TransportError
  | typeof CodecError
  | typeof TxReverted
  | typeof TxUnexplained
  | typeof TxDropped
  | typeof TxLost
  | typeof TxUnsupported
  | typeof TxNoContract
  | typeof TxPartial
  | typeof TransportUnknownChain
  | typeof EnsError
  | typeof PermitUnsupported
  | typeof PermitDeadlineError
  | typeof SafeAppError
  | typeof SafeError
  | typeof SafeQueueError;

/**
 * The package's own errors, with their Schemas. Made when a Schema is first asked for: the
 * classes are read then, not when this module loads.
 */
const knownOf = (): Map<Function, () => Schema.Top> =>
  new Map<Function, () => Schema.Top>([
    [AbiError, Known.abiError],
    [Revert.Reason, Known.revertReason],
    [Revert.Panic, Known.revertPanic],
    [Revert.Unknown, Known.revertUnknown],
    [SignerError, Known.signerError],
    [SignerRejected, Known.signerRejected],
    [DelegationSkipped, Known.delegationSkipped],
    [BlobError, Known.blobError],
    [RpcError, Errors.rpcError],
    [TransportError, Errors.transportError],
    [CodecError, Errors.codecError],
    [TxReverted, Tx.txReverted],
    [TxUnexplained, Tx.txUnexplained],
    [TxDropped, Tx.txDropped],
    [TxLost, Tx.txLost],
    [TxUnsupported, Tx.txUnsupported],
    [TxNoContract, Tx.txNoContract],
    [TxPartial, Tx.txPartial],
    [TransportUnknownChain, Known.unknownChain],
    [EnsError, Known.ensError],
    [PermitUnsupported, Known.permitUnsupported],
    [SafeAppError, Known.safeAppError],
    [PermitDeadlineError, Known.permitDeadlineError],
    [SafeError, Known.safeError],
    [SafeQueueError, Known.safeQueueError],
  ]);

let known: Map<Function, () => Schema.Top> | undefined;

const schemas = new WeakMap<Function, Schema.Top>();

const build = (error: Function): Schema.Top => {
  const definition = definitionOf(error);
  if (definition !== undefined) {
    const { names, types } = definition.fields;
    const fields = Object.fromEntries(
      names.flatMap((name, index) => (name === "_tag" ? [] : [[name, written(types[index]!)]])),
    );
    return ofClass(error as Tagged, definition.name, fields);
  }
  const make = (known ??= knownOf()).get(error);
  // a class neither the package nor `Err.make` built: its instances, which cross no wire
  return make === undefined ? Schema.instanceOf(error as Tagged) : make();
};

/**
 * The Schema of an error class: one `Err.make` built, or one of the package's. Read back, an
 * error is an instance of its class.
 *
 * ```ts
 * error: Schema.Union([Err.schema(EnforcedPause), Err.schema(AbiError.AbiError), Call.Error]),
 * ```
 */
export const schema = <C extends Schemable>(
  error: C,
  // written out, not under a name of this file: a program that exports what this gives names it
): Schema.Codec<InstanceType<C>, { readonly _tag: string }> => {
  let made = schemas.get(error);
  if (made === undefined) {
    made = Predicate.isFunction(error) ? build(error) : Schema.Never;
    schemas.set(error, made);
  }
  return made as never;
};
