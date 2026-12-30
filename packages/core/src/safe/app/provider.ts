/**
 * The Safe around the page, as an EIP-1193 provider that says what EIP-5792 says.
 *
 * | The wallet is asked                   | The page around is asked                                  |
 * | ------------------------------------- | --------------------------------------------------------- |
 * | `eth_accounts`, `eth_requestAccounts` | nothing: the Safe, which the handshake named              |
 * | `eth_chainId`                         | nothing: the chain of the Safe                            |
 * | `wallet_getCapabilities`              | nothing: `atomic` is `"supported"`                        |
 * | `wallet_sendCalls`                    | `sendTransactions`. The id of the batch is the safeTxHash |
 * | `eth_sendTransaction`                 | the same, with one call. It answers the safeTxHash too    |
 * | `wallet_getCallsStatus`               | `getTxBySafeTxHash`, then the receipt, by `rpcCall`       |
 * | `personal_sign`                       | `signMessage`, with the text                              |
 * | `eth_signTypedData_v4`                | `signTypedMessage`                                        |
 * | `wallet_switchEthereumChain`          | nothing: refused, but for its own chain                   |
 * | anything else                         | nothing: 4200                                             |
 *
 * ```text
 * before a prompt        rpcCall eth_getCode(the Safe), until there is code. With none it is refused:
 *                        a Safe that is not deployed signs nothing, and Safe{Wallet} would deploy it
 *                        and never answer
 *                        getSafeInfo, last. Of another Safe than the one the page was opened in:
 *                        refused, or the calls would be proposed to the owners of that one
 * a prompt               waits for as long as the owner takes
 *   "Transaction was rejected"   4001. Also when the owner signed a message, and closed the window
 *                                before the others did
 *   another one is open          -32002, and nothing is posted: see `prompt`
 * a status               100 until it is executed, 200 executed, 400 replaced, 500 failed or reverted.
 *                        Asked every 2 seconds at most for one id, and every 15 once it has been 7 minutes:
 *                        a question that comes sooner waits its turn
 *   Safe{Wallet} cannot  asked again for ten minutes. For one minute when it never said anything of this
 *   say                  id to this page: one of the page before, whose prompt was closed with it, is
 *                        known to nobody. Then it fails, and says to look in the queue of the Safe
 *   by the id of the app 100 while the prompt is open, then that of the safeTxHash it was answered with
 * a message              refused before anyone is asked, when Safe{Wallet} would sign another one:
 *                        bytes that are no text, and a text that is itself the hex of a text
 *   { messageHash, signature }   given when the hash is the one of the message asked for
 *   { messageHash }              getOffChainSignature every 5 seconds, until it is complete
 *   { safeTxHash }               signed by a transaction: "0x", once that one is executed and the
 *                                Safe says that it signed this message (ERC-1271)
 * the page closes        4900, for what was still asked
 * ```
 *
 * The `gas` of a transaction is left out. Safe{Wallet} would make it a limit of the Safe's own,
 * with which calls that fail are in a transaction that succeeds.
 */
import { Deferred, Effect, Option, Result, Schedule, Schema, type Scope } from "effect";
import { ask as isSigned } from "../../crypto/signature/account.ts";
import * as Message from "../../crypto/Message.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import * as Capability from "../../internal/capability.ts";
import { isOf } from "../../internal/isOf.ts";
import { now } from "../../internal/now.ts";
import { codes } from "../../internal/rpcCodes.ts";
import type { SafeAppError } from "../../internal/safeAppError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import { notSent } from "../../signer/refusals.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import * as Made from "../../transport/made.ts";
import { Transport } from "../../transport/service.ts";
import { isOver, pause } from "../waiting.ts";
import { hash as messageHash } from "../message.ts";
import { asking, type Identity, identity, signed, versioned } from "./answers.ts";
import { node } from "./node.ts";
import { SafeApp } from "./service.ts";
import { patiently, persistently } from "./status.ts";

/** What a request is refused with, as a wallet rejects one. */
interface Refusal {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

const refuse = (code: number, message: string): Effect.Effect<never, Refusal> =>
  Effect.fail({ code, message });

/** What the page around says when its user closes the window. */
const REJECTED = "Transaction was rejected";

/** Whether its user closed the window. */
const isRejected = ({ reason }: SafeAppError): boolean =>
  reason._tag === "Refused" && reason.answer === REJECTED;

/** What it did not give, as a wallet says it. */
const refusalOf = (error: SafeAppError): Refusal => {
  const { message, reason } = error;
  if (isRejected(error)) return { code: codes.UserRejectedRequest, message };
  const isAway = reason._tag === "Outside" || reason._tag === "NoAnswer";
  return { code: isAway ? codes.Disconnected : codes.InternalError, message };
};

const sendTransactions = asking("sendTransactions", Schema.Struct({ safeTxHash: Hash.schema }));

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

/** A call as either method that sends one has it. */
interface Call {
  readonly to?: Address.Address | null | undefined;
  readonly data?: Hex.Hex | undefined;
  readonly value?: bigint | undefined;
}

/** Whether Safe{Wallet} reads a text as the hex of another one, and signs that one. */
const isHexOfText = (text: string) =>
  Hex.isHex(text) && text.length % 2 === 0 && Result.isSuccess(Hex.toUtf8Result(text));

/** How long a prompt with no answer keeps the next one from being shown, in milliseconds. */
const HELD = 60_000;

/** What a prompt is refused with once Safe{Wallet} shows a later one: it answers the last alone. */
const forgotten: Refusal = {
  code: codes.InternalError,
  message:
    "Safe{Wallet} was asked for something else before it answered this, and does not say whether it was signed: look there before you ask again",
};

/**
 * Said of a prompt after one with no answer: Safe{Wallet} says "rejected" for it when that one is
 * closed.
 */
const unsure: Refusal = {
  code: codes.InternalError,
  message:
    "Safe{Wallet} closed one of two requests, and does not say which: this one may have been signed. Look there before you ask again",
};

/** A wallet over the Safe, until the scope closes. */
export const make: (
  safe: Identity,
) => Effect.Effect<Eip1193.Provider, never, SafeApp | Scope.Scope> = Effect.fnUntraced(
  function* (safe) {
    const page = yield* node;

    // --- what it is allowed to ask -----------------------------------------------

    /**
     * The user may go to another Safe with this page open: Safe{Wallet} loads the page again, but not
     * when it still has that Safe from a moment ago. A prompt does not say which Safe it is for, so
     * nothing is waited for between this and the prompt.
     */
    const here = identity.pipe(
      Effect.mapError((error): Refusal => ({ ...refusalOf(error), data: notSent })),
      Effect.flatMap(({ address, chainId }) =>
        address === safe.address && chainId === safe.chainId
          ? Effect.void
          : Effect.fail<Refusal>({
              code: codes.Unauthorized,
              message: `Safe{Wallet} now shows the Safe ${address} on chain ${chainId}, and this page is of ${safe.address} on chain ${safe.chainId}. Load the page again`,
              data: notSent,
            }),
      ),
    );

    let deployed = false;
    /**
     * A Safe with no code can sign nothing. When its node cannot say, the owner sees for themself. The
     * code is of the chain of `here`, which is asked after it.
     */
    const ready = Effect.gen(function* () {
      if (deployed) return yield* here;
      const code = yield* getCode(safe.address, "latest").pipe(
        Effect.provideService(Transport, page),
        Effect.orElseSucceed(() => undefined),
      );
      yield* here;
      if (code === "0x") {
        return yield* Effect.fail<Refusal>({
          code: codes.TransactionRejected,
          message:
            "This Safe is not activated yet, and can sign nothing: activate it in Safe{Wallet} first",
          data: notSent,
        });
      }
      deployed = code !== undefined;
    });

    const isSafe = (account: Address.Address | undefined) =>
      account === undefined || account === safe.address
        ? Effect.void
        : refuse(codes.Unauthorized, `The Safe around the page is ${safe.address}, not ${account}`);

    // --- one prompt at a time -----------------------------------------------------

    /** The prompt with no answer yet. */
    let open:
      | { readonly since: number; readonly later: Deferred.Deferred<never, Refusal> }
      | undefined;

    /**
     * Has Safe{Wallet} show a prompt, unless it shows one: it has a single window, and answers for
     * the last request alone. Of two, it would say "rejected" for one its owner signed, or nothing
     * for either, and an app that hears "rejected" has its user pay again.
     *
     * Two windows close with no answer: the one of a message signed on chain, and any whose owner
     * chose "Add to batch". So one with no answer after a minute holds nothing back any more. A
     * later prompt ends it, and is not said refused when what Safe{Wallet} closed may be the other
     * one.
     */
    const prompt = Effect.fnUntraced(function* <A>(
      question: Effect.Effect<A, SafeAppError, SafeApp>,
    ): Effect.fn.Return<A, Refusal, SafeApp> {
      // From when it is asked for, as whoever asks counts it.
      const since = yield* now;
      yield* ready;
      const before = open;
      if (before !== undefined && since - before.since < HELD) {
        return yield* Effect.fail<Refusal>({
          code: codes.ResourceUnavailable,
          message:
            "Safe{Wallet} is already asking for a signature: finish or close it first. If nothing is open there, try again in a minute",
          data: notSent,
        });
      }
      const own = { since, later: Deferred.makeUnsafe<never, Refusal>() };
      open = own;
      if (before !== undefined) yield* Deferred.fail(before.later, forgotten);
      return yield* question.pipe(
        Effect.mapError((error) =>
          before !== undefined && isRejected(error) ? unsure : refusalOf(error),
        ),
        Effect.raceFirst(Deferred.await(own.later)),
        Effect.ensuring(
          Effect.sync(() => {
            if (open === own) open = undefined;
          }),
        ),
      );
    });

    // --- sending ------------------------------------------------------------------

    /** Gives the calls to the owners. What it answers is no transaction hash. */
    const send = Effect.fnUntraced(function* (calls: ReadonlyArray<Call>) {
      const txs = calls.flatMap(({ data = "0x", to, value = 0n }) =>
        to ? [{ to, value: value.toString(), data }] : [],
      );
      if (txs.length < calls.length) {
        return yield* refuse(codes.InvalidParams, "A Safe deploys nothing: a call needs a `to`");
      }
      const { safeTxHash } = yield* prompt(sendTransactions({ txs }, { timeout: "Infinity" }));
      heardOf.add(safeTxHash);
      return safeTxHash;
    });

    /** What Safe{Wallet} gave this page as an id, or has answered about. */
    const heardOf = new Set<string>();
    /** Since when each batch is asked about, and when it may be again. */
    const turns = new Map<string, { readonly since: number; readonly turn: number }>();
    /**
     * A wait asks at each block, for days when the owners take days, and Safe's service counts the
     * questions. They are 2 seconds apart, then a thirtieth of the time it has been, up to 15 seconds.
     * An answer is never kept for the next one. The last block of a chain that stops would be
     * told what was true before it, and nothing would ask again.
     */
    const paced = Effect.fnUntraced(function* (id: string) {
      const asked = yield* now;
      const { since, turn } = turns.get(id) ?? { since: asked, turn: asked };
      const next = Math.max(turn, asked);
      turns.set(id, { since, turn: next + pause(next - since, 2_000) });
      yield* Effect.sleep(next - asked);
      const limit = heardOf.has(id) ? "10 minutes" : "1 minute";
      const status = yield* Effect.mapError(patiently(safe, id, limit), (error) => {
        const { code, message } = refusalOf(error);
        const why = "it does not know it, or the service of Safe is away";
        return {
          code,
          message: `Safe{Wallet} cannot say where ${id} stands: ${why}. Look in the queue of the Safe before you send it again (${message})`,
        };
      });
      heardOf.add(id);
      return status;
    });

    const statusCodes = {
      Confirming: 100,
      Confirmed: 100,
      NonceUsed: 100,
      Executed: 200,
      Failed: 500,
      Replaced: 400,
    };

    /**
     * What became of the prompt of each batch that came with an id of the app: whoever gave up before the
     * owner answered has that id alone, and Safe{Wallet} never hears of it.
     */
    const named = new Map<string, Hash.Hash | "open" | "unsent">();

    const callsStatus = Effect.fnUntraced(function* (id: string) {
      const known = { version: "2.0.0", id, chainId: safe.chainId, atomic: true };
      const hash = named.get(id) ?? id;
      if (hash === "open") return { ...known, status: 100, receipts: [] };
      if (!Schema.is(Hash.schema)(hash)) {
        return yield* refuse(codes.UnknownBundleId, `${id} is no transaction of a Safe`);
      }
      const status = yield* paced(hash);
      const code = statusCodes[status._tag];
      if (!("hash" in status)) return { ...known, status: code, receipts: [] };
      const receipt = yield* getTransactionReceipt(status.hash).pipe(
        Effect.provideService(Transport, page),
        Effect.mapError(({ message }): Refusal => ({ code: codes.InternalError, message })),
      );
      // The node may be behind the service: it is in a block when the node has its receipt.
      if (receipt === null || !isOf(status.hash, receipt.transactionHash)) {
        return { ...known, status: 100, receipts: [] };
      }
      // The calls may fail in a transaction that did not. One that reverted after all, in another
      // block than the service saw it in, is what the node says it is.
      const failed = status._tag === "Failed" || receipt.status === "reverted";
      const ran: "success" | "reverted" = failed ? "reverted" : "success";
      return { ...known, status: failed ? 500 : code, receipts: [{ ...receipt, status: ran }] };
    });

    // --- signing ------------------------------------------------------------------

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

    // --- the methods ----------------------------------------------------------------

    const serve = <M extends Method.Any>(
      method: M,
      respond: (...args: Parameters<M>) => Effect.Effect<M["result"]["Type"], Refusal, SafeApp>,
    ): readonly [string, (params: unknown) => Effect.Effect<unknown, Refusal, SafeApp>] => {
      const decode = Schema.decodeUnknownEffect(method.params as Schema.Codec<Parameters<M>>);
      const encode = Schema.encodeEffect(method.result as Schema.Codec<unknown>);
      return [
        method.method,
        (params) =>
          decode(params).pipe(
            Effect.mapError(({ message }): Refusal => ({ code: codes.InvalidParams, message })),
            Effect.flatMap((args) => respond(...args)),
            Effect.flatMap((result) =>
              Effect.mapError(encode(result), ({ message }): Refusal => ({
                code: codes.InternalError,
                message,
              })),
            ),
          ),
      ];
    };

    const methods = new Map([
      serve(Wallet.accounts, () => Effect.succeed([safe.address])),
      serve(Wallet.requestAccounts, () => Effect.succeed([safe.address])),
      serve(Wallet.chainId, () => Effect.succeed(safe.chainId)),
      serve(Wallet.getCapabilities, (_account, chainIds) =>
        Effect.succeed(
          chainIds?.includes(safe.chainId) === false
            ? {}
            : { [safe.chainId]: { atomic: { status: "supported" } } },
        ),
      ),
      serve(Wallet.sendCalls, ({ calls, capabilities, chainId, from, id }) =>
        Effect.gen(function* () {
          yield* isSafe(from);
          if (chainId !== safe.chainId) {
            return yield* refuse(
              codes.UnsupportedChainId,
              `The Safe is on chain ${safe.chainId}, and the calls are for chain ${chainId}`,
            );
          }
          const lacking = Capability.required(
            capabilities,
            ...calls.map((call) => call.capabilities),
          );
          if (lacking !== undefined) {
            return yield* refuse(
              codes.UnsupportedNonOptionalCapability,
              `Safe{Wallet} has no capability "${lacking}"`,
            );
          }
          if (id === undefined) return { id: yield* send(calls) };
          named.set(id, "open");
          const hash = yield* send(calls).pipe(
            Effect.onError(() => Effect.sync(() => named.set(id, "unsent"))),
          );
          named.set(id, hash);
          return { id: hash };
        }),
      ),
      serve(Wallet.getCallsStatus, callsStatus),
      serve(Wallet.sendTransaction, ({ chainId = safe.chainId, data, from, to, value }) =>
        chainId === safe.chainId
          ? Effect.andThen(isSafe(from), send([{ to, data, value }]))
          : refuse(
              codes.InvalidParams,
              `The Safe is on chain ${safe.chainId}, and the transaction is for chain ${chainId}`,
            ),
      ),
      serve(Wallet.personalSign, (message, account) =>
        Effect.andThen(isSafe(account), personalSign(message)),
      ),
      serve(Wallet.signTypedDataV4, (account, text) =>
        Effect.andThen(isSafe(account), signTypedData(text)),
      ),
      serve(Wallet.switchEthereumChain, ({ chainId }) =>
        chainId === safe.chainId
          ? Effect.void
          : refuse(
              codes.UnsupportedMethod,
              `a Safe is on one chain, and this one is on ${safe.chainId}. Open a Safe of chain ${chainId} in Safe{Wallet}`,
            ),
      ),
    ]);

    // It tells the app nothing: Safe{Wallet} does not say when its user goes to another Safe. The
    // next prompt finds out.
    const { provider } = yield* Made.make(
      (method, params) =>
        methods.get(method)?.(params) ??
        refuse(codes.UnsupportedMethod, `Safe{Wallet} does not serve ${method} to a page`),
    );
    return provider;
  },
);
