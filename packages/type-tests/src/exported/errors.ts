/**
 * Errors and their Schemas: what an application declares as the failure of a query or of a
 * command, to send it over a wire or keep it in a log. This file imports the modules whose
 * errors it lists. Every class is declared in a file of the package it cannot import.
 */
import {
  Abi,
  AbiError,
  Call,
  CodecError,
  Err,
  Ev,
  Revert,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { Effect, Schema } from "effect";
import { paid, write } from "./calls.js";
import { ExceededMaxDeposit, NonexistentToken, Unauthorized } from "./definitions.js";

// a failure, as a union of the Schemas of the classes it may be
export const ReadFailure = Schema.Union([
  Err.schema(Revert.Reason),
  Err.schema(Revert.Panic),
  Err.schema(Revert.Unknown),
  Err.schema(AbiError.AbiError),
  Err.schema(Transport.UnknownChain),
]);
export const SendFailure = Schema.Union([
  Err.schema(Signer.Rejected),
  Err.schema(Tx.Unsupported),
  Err.schema(Tx.Dropped),
  Err.schema(Tx.Unexplained),
]);
// what a transaction most likely reverted with, for a function of one's own
export const likelyOf = ({ likely }: Tx.Unexplained) => likely;
export const NameFailure = Schema.Union([Err.schema(Ens.Error)]);
// the errors of a node or a wallet, and the Schemas of the types of the same name
export const NodeFailure = Schema.Union([
  Call.Error,
  Transport.Error,
  Err.schema(Signer.Error),
  Err.schema(CodecError.CodecError),
]);

// one built, what it is written as, and the function that reads it back
export const refused = new Signer.Rejected({ message: "The user refused to sign" });
export const written = Schema.encodeUnknownSync(SendFailure)(refused);
export const readBack = Schema.decodeUnknownEffect(ReadFailure);
export const asText = Schema.fromJsonString(SendFailure);
export const limited = RpcError.fromWire({ code: -32005, message: "Too many requests" });
// what an error is written as: the reasons as they are written, which the package does not name
export const encodeNode = Schema.encodeUnknownSync(NodeFailure);
export const encodeTransport = Schema.encodeSync(Err.schema(TransportError.TransportError));
export const decodeRpc = Schema.decodeUnknownSync(Err.schema(RpcError.RpcError));

// functions of one's own that keep their type parameter
export const orRefused = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Err.schema(Signer.Rejected), Err.schema(Transport.UnknownChain)]);
export const orPanic = <const E extends Tx.Dropped | Tx.Unsupported>(error: E) =>
  Effect.fail(error).pipe(Effect.catch(() => Effect.fail(new Revert.Panic({ code: 0x01 }))));
export const encoderOf = <
  const Classes extends ReadonlyArray<typeof Revert.Panic | typeof Tx.Dropped>,
>(
  classes: Classes,
) => Schema.encodeUnknownEffect(Schema.Union(classes.map(Err.schema)));
export const orNode = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Call.Error, Transport.Error]);
export const unlessUnreachable = <A, R>(effect: Effect.Effect<A, Transport.Error, R>) =>
  effect.pipe(
    Effect.catchReason("TransportError", "Unreachable", () => Effect.succeed(undefined)),
    Effect.catchReason("RpcError", "LimitExceeded", (reason) => Effect.succeed(reason._tag)),
  );

// a send's failure, with the errors of a contract: listed, or those of the calls
export const DepositFailure = Schema.Union([
  Tx.Reverted.schema([
    Err.schema(ExceededMaxDeposit),
    Err.schema(NonexistentToken),
    Err.schema(Unauthorized),
  ]),
  Err.schema(Tx.Dropped),
  Err.schema(Tx.Unsupported),
  Err.schema(Tx.NoContract),
  Err.schema(Ev.Replaced),
  Err.schema(Tx.Partial),
  Err.schema(Signer.Rejected),
  Err.schema(Signer.Error),
  Transport.Error,
]);
export const RevertedOfCalls = Tx.Reverted.schema(Err.of([write, paid]).map(Err.schema));
export const Unlisted = Schema.Union([Err.schema(Tx.Reverted), Err.schema(Tx.Partial)]);
export const encodeDeposit = Schema.encodeUnknownSync(Schema.toCodecJson(DepositFailure));
export const readExceeded = Schema.decodeUnknownSync(Err.schema(ExceededMaxDeposit));
// functions of one's own over any errors, or any calls
export const revertedOf = <const Errors extends ReadonlyArray<Schema.Top>>(errors: Errors) =>
  Tx.Reverted.schema(errors);
export const revertedOfCalls = <const C extends ReadonlyArray<Call.Call<any, any, any>>>(
  calls: C,
) => Tx.Reverted.schema(Err.of(calls).map(Err.schema));

// an error whose field `message` is bytes, as a router wraps another: made, parsed, and read
export class ExecutionFailed extends Err.make("ExecutionFailed", {
  commandIndex: Abi.uint256,
  message: Abi.bytes,
}) {}
export const Wrapping = Abi.parse(["error ExecutionFailed(uint256 commandIndex, bytes message)"]);
export const wrapped = new Wrapping.ExecutionFailed({ commandIndex: 1n, message_: "0x" }).message_;
export const innerOf = (error: ExecutionFailed) => Err.decode([Unauthorized], error.message_);
// beside a field named `message_`, it takes the next name
export class Both extends Err.make("Both", { message: Abi.bytes, message_: Abi.uint256 }) {}
export const BothParsed = Abi.parse(["error Both(bytes message, uint256 message_)"]);
export const both = new Both({ message__: "0x", message_: 1n });
export const bothParsed = new BothParsed.Both({ message__: "0x", message_: 1n }).message__;
export const encodeWrapped = Schema.encodeUnknownSync(Err.schema(ExecutionFailed));

// what a failure is of, and the failures of a contract left out
export const asked = Call.callOf;
export const orNothing = <A, E, R>(read: Effect.Effect<A, E | Call.Error, R>) =>
  read.pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed(undefined)));
export const tags = [...Call.contractTags, "ExecutionFailed"] as const;
