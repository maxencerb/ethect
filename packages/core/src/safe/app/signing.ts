/**
 * The messages that an app has the owners of the Safe sign.
 *
 * ```text
 * a message              refused before anyone is asked, when Safe{Wallet} would sign another one:
 *                        bytes that are no text, and a text that is itself the hex of a text
 *   { messageHash, signature }   given when the hash is the one of the message asked for
 *   { messageHash }              getOffChainSignature every 5 seconds, until it is complete
 *   { safeTxHash }               signed by a transaction: "0x", once that one is executed and the
 *                                Safe says that it signed this message (ERC-1271)
 * ```
 */
import { Effect, Option, Result, Schedule, Schema } from "effect";
import { ask as isSigned } from "../../crypto/signature/account.ts";
import * as Message from "../../crypto/Message.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import { codes } from "../../internal/rpcCodes.ts";
import type { SafeAppError } from "../../internal/safeAppError.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { Transport } from "../../transport/service.ts";
import { hash as messageHash } from "../message.ts";
import { isOver } from "../waiting.ts";
import { asking, type Identity, signed, versioned } from "./answers.ts";
import type { Prompt } from "./prompt.ts";
import { type Refusal, refusalOf, refuse } from "./refusal.ts";
import type { SafeApp } from "./service.ts";
import { persistently } from "./status.ts";

// Of an on-chain signature, the transaction that makes it. Otherwise the signature, or the hash
// alone while it is not complete.
const signature = Schema.Union([
  Schema.Struct({ safeTxHash: Hash.schema }),
  Schema.Struct({ messageHash: Hash.schema, signature: Schema.optionalKey(Hex.schema) }),
]);
const prompts = {
  message: asking("signMessage", signature),
  typedData: asking("signTypedMessage", signature),
};

/** How often what has to come from the owners is looked for. */
const again = Schedule.spaced("5 seconds");

/** Whether Safe{Wallet} reads a text as the hex of another one, and signs that one. */
const isHexOfText = (text: string) =>
  Hex.isHex(text) && text.length % 2 === 0 && Result.isSuccess(Hex.toUtf8Result(text));

/** The signatures of a page: `page` is the node of the Safe. */
export const signing = (safe: Identity, page: Transport["Service"], prompt: Prompt) => {
  /** The signature of a message once every owner it takes has signed. */
  const complete = (hash: Hash.Hash) =>
    signed(hash).pipe(
      Effect.repeat({ schedule: again, while: Option.isNone }),
      Effect.map(Option.getOrElse(() => "0x" as const)),
      Effect.mapError(refusalOf),
    );

  /**
   * The empty signature, which is good once the Safe has executed the transaction that signs. The
   * Safe itself says of which message. Its node may be behind Safe's service: it has a minute.
   */
  const executed = Effect.fnUntraced(function* (safeTxHash: Hash.Hash, digest: Hash.Hash) {
    const last = yield* persistently(safe, safeTxHash).pipe(
      Effect.repeat({ schedule: again, until: isOver }),
      Effect.mapError(refusalOf),
    );
    if (last._tag !== "Executed") {
      return yield* refuse(
        codes.TransactionRejected,
        "The owners did not sign the message in the end",
      );
    }
    const good = yield* isSigned(safe.address, digest, "0x").pipe(
      Effect.provideService(Transport, page),
      Effect.orElseSucceed(() => false),
      Effect.repeat({ schedule: again, times: 12, until: (is) => is }),
    );
    return good
      ? ("0x" as const)
      : yield* refuse(
          codes.InternalError,
          "The owners executed a transaction, and the Safe does not say that it signed this message",
        );
  });

  /** Has the owners sign, and checks that what they signed is what was asked for. */
  const sign = Effect.fnUntraced(function* (
    question: Effect.Effect<typeof signature.Type, SafeAppError, SafeApp>,
    digest: Hash.Hash,
  ): Effect.fn.Return<Hex.Hex, Refusal, SafeApp> {
    // before the owner is asked: what they sign could not be checked without it
    const own = yield* Effect.mapError(versioned(safe), refusalOf);
    const answer = yield* prompt(question);
    if ("safeTxHash" in answer) return yield* executed(answer.safeTxHash, digest);
    if (answer.messageHash !== messageHash(own, digest)) {
      return yield* refuse(
        codes.InternalError,
        "Safe{Wallet} had the owners sign another message than the one it was given",
      );
    }
    return answer.signature ?? (yield* complete(answer.messageHash));
  });

  const personalSign = Effect.fnUntraced(function* (message: Hex.Hex) {
    // A mark at the start of a text (U+FEFF) is a part of it: left out, the owners would sign
    // another one.
    const read = Result.all([Hex.toUtf8Result(message), Message.digest({ raw: message })]);
    if (Result.isFailure(read)) {
      return yield* refuse(
        codes.InvalidParams,
        "Safe{Wallet} signs text, and these bytes are none",
      );
    }
    const [text, digest] = read.success;
    if (isHexOfText(text)) {
      return yield* refuse(
        codes.InvalidParams,
        `Safe{Wallet} would sign the text that ${text} is the hex of, and not this one`,
      );
    }
    return yield* sign(prompts.message({ message: text }, { timeout: "Infinity" }), digest);
  });

  const signTypedData = Effect.fnUntraced(function* (text: string) {
    const read = Result.flatMap(
      Result.try(() => JSON.parse(text)),
      (typedData) => Result.map(TypedData.digest(typedData), (digest) => ({ typedData, digest })),
    );
    if (Result.isFailure(read)) {
      return yield* refuse(codes.InvalidParams, "The typed data cannot be read");
    }
    const { digest, typedData } = read.success;
    return yield* sign(prompts.typedData({ typedData }, { timeout: "Infinity" }), digest);
  });

  return { personalSign, signTypedData };
};
