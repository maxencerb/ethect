/**
 * A signed operation as what `Tx.submit` gives: a handle that `Tx.wait` follows, that is stored as
 * text, and that holds the operation, to give it again.
 *
 * ```text
 * {"_tag":"Handle","kind":"erc4337","id":"0x…","from":"0x…","chainId":8453,
 *  "signed":"{\"version\":\"0.6\",\"entryPoint\":\"0x…\",\"operation\":{…}}"}
 * ```
 *
 * The operation is written as a bundler takes it. What is read back is hashed again: an operation
 * that is not the one of its `id` is none.
 */
import { Effect, Option, Result, Schema } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Wire from "../../rpc/shapes/bundler/UserOperation.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { On, UserOperation } from "../UserOperation.ts";
import { fromV06 } from "./forms.ts";
import { hash } from "./hash.ts";
import { signed } from "./wire.ts";

/** The kind of the handles of operations: the `id` of one is the hash of an operation. */
export const KIND = "erc4337";

const Text = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literals(["0.6", "0.7", "0.8", "0.9"]),
    entryPoint: Address.wireSchema,
    operation: Wire.anySchema,
  }),
);
const write = Schema.encodeEffect(Text);
const read = Schema.decodeUnknownOption(Text);

/** A signed operation, as the text that its handle holds. */
export const textOf = (
  operation: UserOperation,
  { version, address: entryPoint }: EntryPoint,
): Effect.Effect<string, AbiError> =>
  Effect.flatMap(signed(operation, { version, address: entryPoint }), (operation) =>
    Effect.mapError(
      write({ version, entryPoint, operation }),
      ({ message }) => new AbiError({ message: `Cannot write the operation: ${message}` }),
    ),
  );

/** The handle of an operation, by its hash and its text. */
export const handleOf = (
  id: Hash.Hash,
  signed: string,
  from: Address.Address,
  chainId: number,
): Tx.Handle => ({ _tag: "Handle", kind: KIND, id, from, chainId, signed });

/**
 * A signed operation as `Tx.submit` gives one, before it is sent: store it with `Tx.toJson`, give it
 * to `UserOperation.send`, wait for it with `Tx.wait`. After a reload, `Tx.fromJson` reads it back,
 * and sending it again is safe: it is the same operation, which runs once.
 *
 * ```text
 * RPC       none
 * ```
 */
export const pending = (
  operation: UserOperation,
  { entryPoint, chainId }: On,
): Effect.Effect<Tx.Handle, AbiError> =>
  Effect.gen(function* () {
    const id = yield* hash(operation, { entryPoint, chainId });
    return handleOf(id, yield* textOf(operation, entryPoint), operation.sender, chainId);
  });

/** The operation that a handle holds, and the entry point it is for. */
export interface Held {
  readonly operation: UserOperation;
  readonly entryPoint: EntryPoint;
}

/** Reads the operation of a handle. There is none in the handle of another signer. */
export const heldIn = ({
  kind,
  id,
  chainId,
  signed,
}: Tx.Handle): Effect.Effect<Option.Option<Held>> => {
  const found = kind === KIND && signed !== undefined ? read(signed) : Option.none();
  if (Option.isNone(found)) return Effect.succeedNone;
  const { version, entryPoint: address, operation: wire } = found.value;
  const operation =
    "initCode" in wire ? Result.getOrUndefined(fromV06(wire)) : (wire as UserOperation);
  const entryPoint = { version, address };
  if (operation === undefined || (version === "0.6") !== "initCode" in wire) {
    return Effect.succeedNone;
  }
  return Effect.match(hash(operation, { entryPoint, chainId }), {
    onFailure: () => Option.none(),
    onSuccess: (own) =>
      own === id.toLowerCase() ? Option.some({ operation, entryPoint }) : Option.none(),
  });
};
