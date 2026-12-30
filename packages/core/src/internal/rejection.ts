/** What a wallet or a bundler made here rejects with: the error object of a JSON-RPC answer. */
import { Cause, Option } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { CodecError } from "../errors/CodecError.ts";
import type * as RpcError from "../errors/RpcError.ts";
import type * as Transport from "../transport/service.ts";
import { codes } from "./rpcCodes.ts";

type Failure = typeof RpcError.Wire.Type;

/**
 * Why a request has no answer: what it failed with. A defect is told after `failed`, and by its
 * kind alone: what it says may hold what was being read.
 */
export const failureOf = <E>(cause: Cause.Cause<E>, failed: string): E | Failure =>
  Option.getOrElse(Cause.findErrorOption(cause), () => {
    const defect = Cause.squash(cause);
    const kind = defect instanceof Error ? defect.name : typeof defect;
    return { code: codes.InternalError, message: `${failed}: ${kind}` };
  });

/**
 * What the node answered, as a wallet or a bundler passes it on. A node that did not answer is its
 * own failure, and so is a call that does not encode.
 */
export const passedOn = (error: Transport.Error | CodecError | AbiError): Failure =>
  error._tag === "RpcError"
    ? { code: error.code, message: error.message, data: error.data }
    : { code: codes.InternalError, message: error.message };
