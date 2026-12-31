/**
 * The Schemas of the errors of encoding, of events, of reverts, of signers, of delegation, of chains, of ENS
 * and of Safe: built the first time one is asked for, then kept. Each is its own definition, so a
 * program ships the ones it reaches and none of the custom errors' machinery. Those of a request
 * are in `errors/schemas.ts`, those of a send in `tx/schemas.ts`.
 *
 * Written, an error is its tag and its fields; read back, it is an instance of its class, so
 * `instanceof`, its message and `catchTag` work on both sides.
 */
import { Cause, Schema, SchemaGetter } from "effect";
import { BlobError } from "../../blob/errors.ts";
import { DelegationSkipped } from "../../delegation/errors.ts";
import { EvReplaced } from "../../events/errors.ts";
import { EnsError } from "../../internal/ensError.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { bare, codecError, rpcError, transportError } from "../../errors/schemas.ts";
import { ofClass, once } from "../../internal/errorSchema.ts";
import { absent } from "../../internal/schema.ts";
import { SafeAppError } from "../../internal/safeAppError.ts";
import { SafeError, SafeQueueError } from "../../internal/safeError.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Address from "../../primitives/Address.ts";
import { SignerError, SignerRejected } from "../../signer/errors.ts";
import { TransportUnknownChain } from "../../transport/unknownChain.ts";
import * as Revert from "../Revert.ts";

export const abiError = once<typeof AbiError>(() =>
  ofClass(AbiError, "AbiError", {
    reason: bare<AbiError["reason"]["_tag"]>([
      "OutOfRange",
      "InvalidValue",
      "InvalidData",
      "NoData",
      "InvalidDefinition",
      "NotFound",
    ]),
    message: Schema.String,
  }),
);

export const evReplaced = once<typeof EvReplaced>(() =>
  ofClass(EvReplaced, "EvReplaced", { message: Schema.String }),
);

export const revertReason = once<typeof Revert.Reason>(() =>
  ofClass(Revert.Reason, "RevertReason", {
    message: Schema.String,
  }),
);

export const revertPanic = once<typeof Revert.Panic>(() =>
  ofClass(Revert.Panic, "RevertPanic", { code: Schema.Number }),
);

export const revertUnknown = once<typeof Revert.Unknown>(() =>
  ofClass(Revert.Unknown, "RevertUnknown", {
    selector: Hex.schema,
    data: Hex.schema,
    cause: Schema.optionalKey(Schema.Union([rpcError(), transportError()])),
  }),
);

/** What `onSigned` failed with: any value, which a wire carries as it carries a defect. */
const unknownError = () =>
  Schema.instanceOf(Cause.UnknownError).pipe(
    Schema.encodeTo(
      Schema.TaggedStruct("UnknownError", { message: Schema.String, cause: Schema.Defect() }),
      {
        decode: SchemaGetter.transform(
          ({ cause, message }) => new Cause.UnknownError(cause, message),
        ),
        encode: SchemaGetter.transform(({ cause, message }) => ({
          _tag: "UnknownError" as const,
          message,
          cause,
        })),
      },
    ),
  );

export const signerError = once<typeof SignerError>(() =>
  ofClass(SignerError, "SignerError", {
    reason: Schema.Union([
      Schema.TaggedStruct("MissingNonce", { nonce: Schema.Number }),
      Schema.TaggedStruct("MissingKey", { variable: Schema.String }),
      Schema.TaggedStruct("GasPriceTooHigh", {
        gasPrice: Schema.BigInt,
        maxGasPrice: Schema.BigInt,
      }),
      Schema.TaggedStruct("FeeTooHigh", { fee: Schema.BigInt, maxFee: Schema.BigInt }),
      bare<SignerError["reason"]["_tag"]>([
        "Unauthorized",
        "ChainMismatch",
        "UnknownChain",
        "Disconnected",
        "InvalidKey",
        "UnknownBatch",
        "Unknown",
        "InsufficientFunds",
        "FeeTooLow",
        "GasTooLow",
        "AlreadyKnown",
        "ReplacementUnderpriced",
        "RequestPending",
        "Unsupported",
        "TimedOut",
      ]),
    ]),
    message: Schema.String,
    cause: Schema.optionalKey(
      Schema.Union([rpcError(), codecError(), safeQueueError(), unknownError()]),
    ),
  }),
);

export const signerRejected = once<typeof SignerRejected>(() =>
  ofClass(SignerRejected, "SignerRejected", {
    chainId: Schema.optionalKey(Schema.Number),
    message: Schema.String,
  }),
);

export const delegationSkipped = once<typeof DelegationSkipped>(() =>
  ofClass(DelegationSkipped, "DelegationSkipped", {
    reason: bare<DelegationSkipped["reason"]["_tag"]>([
      "Chain",
      "Nonce",
      "Code",
      "Delegate",
      "Signature",
    ]),
    authority: Schema.optionalKey(Address.wireSchema),
    message: Schema.String,
  }),
);

export const blobError = once<typeof BlobError>(() =>
  ofClass(BlobError, "BlobError", {
    reason: bare<BlobError["reason"]["_tag"]>([
      "InvalidBlob",
      "InvalidSidecar",
      "InvalidBytes",
      "Kzg",
      "NotFound",
      "Unreachable",
    ]),
    message: Schema.String,
  }),
);

export const unknownChain = once<typeof TransportUnknownChain>(() =>
  ofClass(TransportUnknownChain, "TransportUnknownChain", {
    chainId: Schema.Number,
    message: Schema.String,
  }),
);

export const ensError = once<typeof EnsError>(() =>
  ofClass(EnsError, "EnsError", {
    reason: bare<EnsError["reason"]["_tag"]>(["InvalidName", "Gateway", "Resolver"]),
    message: Schema.String,
  }),
);

export const safeAppError = once<typeof SafeAppError>(() =>
  ofClass(SafeAppError, "SafeAppError", {
    reason: Schema.Union([
      Schema.TaggedStruct("Refused", { answer: absent(Schema.String) }),
      bare<SafeAppError["reason"]["_tag"]>(["Outside", "NoAnswer", "Unreadable"]),
    ]),
    message: Schema.String,
    cause: Schema.optionalKey(codecError()),
  }),
);

export const safeError = once<typeof SafeError>(() =>
  ofClass(SafeError, "SafeError", {
    reason: bare<SafeError["reason"]["_tag"]>([
      "NotASafe",
      "NotAnOwner",
      "Contract",
      "Mismatch",
      "Signature",
      "NotEnough",
      "Nonce",
      "Refund",
      "NoMultiSend",
      "Setup",
      "Unreadable",
    ]),
    message: Schema.String,
  }),
);

export const safeQueueError = once<typeof SafeQueueError>(() =>
  ofClass(SafeQueueError, "SafeQueueError", {
    reason: Schema.Union([
      Schema.TaggedStruct("RateLimited", { retryAt: absent(Schema.DateTimeUtcFromString) }),
      Schema.TaggedStruct("LogsMissing", { executions: Schema.Number }),
      bare<SafeQueueError["reason"]["_tag"]>([
        "Unauthorized",
        "NotFound",
        "Refused",
        "Unavailable",
        "Unreadable",
      ]),
    ]),
    message: Schema.String,
    mayHaveIt: Schema.optionalKey(Schema.Boolean),
    cause: Schema.optionalKey(codecError()),
  }),
);
