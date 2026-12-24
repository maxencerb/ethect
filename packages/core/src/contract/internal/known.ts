/**
 * The Schemas of the errors of encoding, of reverts, of signers, of delegation, of chains, of ENS
 * and of Safe: built the first time one is asked for, then kept. Each is its own definition, so a
 * program ships the ones it reaches and none of the custom errors' machinery. Those of a request are in
 * `errors/schemas.ts`, those of a send in `tx/schemas.ts`.
 *
 * Written, an error is its tag and its fields; read back, it is an instance of its class, so
 * `instanceof`, its message and `catchTag` work on both sides.
 */
import { Schema } from "effect";
import { BlobError } from "../../blob/errors.ts";
import { DelegationSkipped } from "../../delegation/errors.ts";
import { EnsError } from "../../internal/ensError.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { codecError, rpcError, transportError } from "../../errors/schemas.ts";
import { ofClass, once } from "../../internal/errorSchema.ts";
import { SafeAppError } from "../../internal/safeAppError.ts";
import { SafeError, SafeQueueError } from "../../internal/safeError.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Address from "../../primitives/Address.ts";
import { SignerError, SignerRejected } from "../../signer/errors.ts";
import { PermitDeadlineError, PermitUnsupported } from "../../standards/internal/unsupported.ts";
import { TransportUnknownChain } from "../../transport/unknownChain.ts";
import * as Revert from "../Revert.ts";

export const abiError = once<typeof AbiError>(() =>
  ofClass(AbiError, "AbiError", { message: Schema.String }),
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

export const signerError = once<typeof SignerError>(() =>
  ofClass(SignerError, "SignerError", {
    reason: Schema.Literals([
      "Unauthorized",
      "ChainMismatch",
      "UnknownChain",
      "Disconnected",
      "InvalidKey",
      "UnknownBatch",
      "Unknown",
      "MissingNonce",
      "InsufficientFunds",
      "FeeTooLow",
      "GasTooLow",
      "AlreadyKnown",
      "ReplacementUnderpriced",
      "RequestPending",
      "Unsupported",
    ]),
    message: Schema.String,
    nonce: Schema.optionalKey(Schema.Number),
    cause: Schema.optionalKey(Schema.Union([rpcError(), codecError(), safeQueueError()])),
  }),
);

export const signerRejected = once<typeof SignerRejected>(() =>
  ofClass(SignerRejected, "SignerRejected", {
    message: Schema.String,
  }),
);

export const delegationSkipped = once<typeof DelegationSkipped>(() =>
  ofClass(DelegationSkipped, "DelegationSkipped", {
    reason: Schema.Literals(["chain", "nonce", "code", "signature"]),
    authority: Schema.optionalKey(Address.wireSchema),
    message: Schema.String,
  }),
);

export const blobError = once<typeof BlobError>(() =>
  ofClass(BlobError, "BlobError", {
    reason: Schema.Literals([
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
    reason: Schema.Literals(["InvalidName", "Gateway", "Resolver"]),
    message: Schema.String,
  }),
);

export const permitUnsupported = once<typeof PermitUnsupported>(() =>
  ofClass(PermitUnsupported, "PermitUnsupported", {
    reason: Schema.Literals(["none", "other", "domain", "signature"]),
    token: Address.wireSchema,
    message: Schema.String,
  }),
);

export const permitDeadlineError = once<typeof PermitDeadlineError>(() =>
  ofClass(PermitDeadlineError, "PermitDeadlineError", {
    reason: Schema.Literals(["past", "milliseconds", "clock"]),
    message: Schema.String,
  }),
);

export const safeAppError = once<typeof SafeAppError>(() =>
  ofClass(SafeAppError, "SafeAppError", {
    reason: Schema.Literals(["Outside", "NoAnswer", "Refused", "Unreadable"]),
    message: Schema.String,
    answer: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(codecError()),
  }),
);

export const safeError = once<typeof SafeError>(() =>
  ofClass(SafeError, "SafeError", {
    reason: Schema.Literals([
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
    reason: Schema.Literals([
      "Unauthorized",
      "RateLimited",
      "NotFound",
      "Refused",
      "Unavailable",
      "Unreadable",
    ]),
    message: Schema.String,
    mayHaveIt: Schema.optionalKey(Schema.Boolean),
    retryAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
    cause: Schema.optionalKey(codecError()),
  }),
);
