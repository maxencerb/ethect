/** How the library makes an `AbiError`: a reason, and its words. */
import { Result } from "effect";
import { AbiError } from "../errors/AbiError.ts";

/** The tags of the reasons of an `AbiError`. */
export type Tag = AbiError["reason"]["_tag"];

export const abiError = (tag: Tag, message: string): AbiError =>
  new AbiError({ reason: { _tag: tag }, message });

/** {@link abiError} as the failure of a `Result`. */
export const failed = (tag: Tag, message: string): Result.Result<never, AbiError> =>
  Result.fail(abiError(tag, message));

/** The same failure, with what it is about in front of its words. */
export const about = (what: string, { reason, message }: AbiError): AbiError =>
  new AbiError({ reason, message: `${what}: ${message}` });
