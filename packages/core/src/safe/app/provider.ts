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
 * a prompt               waits for as long as the owner takes
 *   "Transaction was rejected"   4001. Also when the owner signed a message, and closed the window
 *                                before the others did
 * a status               100 until it is executed, 200 executed, 400 replaced, 500 failed. Asked at most
 *                        every 2 seconds for one id: a question that comes sooner waits its turn
 * a message              refused before anyone is asked, when Safe{Wallet} would sign another one:
 *                        bytes that are no text, and a text that is itself the hex of a text
 *   { messageHash, signature }   given when the hash is the one of the message asked for
 *   { messageHash }              getOffChainSignature every 5 seconds, until it is complete
 *   { safeTxHash }               signed by a transaction: "0x", once that one is executed
 * ```
 *
 * The `gas` of a transaction is left out. Safe{Wallet} would make it a limit of the Safe's own, with
 * which calls that fail are in a transaction that succeeds.
 */
import { Clock, Effect, FiberSet, Option, Result, Schedule, Schema, type Scope } from "effect";
import * as Message from "../../crypto/Message.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import { TransportError } from "../../errors/TransportError.ts";
import * as Capability from "../../internal/capability.ts";
import { codes } from "../../internal/rpcCodes.ts";
import type { SafeAppError } from "../../internal/safeAppError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { Transport } from "../../transport/service.ts";
import { hash as messageHash } from "../message.ts";
import type * as Safe from "../Safe.ts";
import { asking, signed } from "./answers.ts";
import { SafeApp } from "./service.ts";
import { isOver, status } from "./status.ts";

/** What a request is refused with, as a wallet rejects one. */
interface Refusal {
  readonly code: number;
  readonly message: string;
}

const refuse = (code: number, message: string): Effect.Effect<never, Refusal> =>
  Effect.fail({ code, message });

/** What the page around says when its user closes the window. */
const REJECTED = "Transaction was rejected";

/** What it did not give, as a wallet says it. */
const refusalOf = (error: SafeAppError): Refusal => {
  const { answer, message, reason } = error;
  if (answer === REJECTED) return { code: codes.UserRejectedRequest, message };
  const gone = reason === "Outside" || reason === "NoAnswer";
  return { code: gone ? codes.Disconnected : codes.InternalError, message };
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

/** The node of the page around: what it answers is what Safe{Wallet} sees. */
const node = Effect.map(SafeApp, (app): Transport["Service"] => ({
  request: (method, params) =>
    Effect.mapError(
      app.request("rpcCall", { call: method, params }),
      (cause) =>
        new TransportError({ reason: { _tag: "Unreachable" }, message: cause.message, cause }),
    ),
}));

/** How often what has to come from the owners is looked for. */
const again = Schedule.spaced("5 seconds");

/** A call as either method that sends one has it. */
interface Call {
  readonly to?: Address.Address | null | undefined;
  readonly data?: Hex.Hex | undefined;
  readonly value?: bigint | undefined;
}

const decoder = new TextDecoder("utf-8", { fatal: true });

/** The text that bytes in hex are, when they are one. */
const textOf = (bytes: Hex.Hex) =>
  Result.flatMap(Hex.toBytesResult(bytes), (read) => Result.try(() => decoder.decode(read)));

/** Whether Safe{Wallet} reads a text as the hex of another one, and signs that one. */
const isHexOfText = (text: string) =>
  Hex.isHex(text) && text.length % 2 === 0 && Result.isSuccess(textOf(text));

/** A wallet over the Safe, until the scope closes. */
export const make: (
  safe: Safe.Info,
) => Effect.Effect<Eip1193.Provider, never, SafeApp | Scope.Scope> = Effect.fnUntraced(
  function* (safe) {
    const page = yield* node;

    // --- what it is allowed to ask -----------------------------------------------

    let deployed = false;
    /** A Safe with no code can sign nothing. When its node cannot say, the owner sees for themself. */
    const ready = Effect.suspend(() =>
      deployed
        ? Effect.void
        : getCode(safe.address, "latest").pipe(
            Effect.provideService(Transport, page),
            Effect.orElseSucceed(() => undefined),
            Effect.flatMap((code) => {
              if (code === "0x") {
                return refuse(
                  codes.TransactionRejected,
                  "This Safe is not activated yet, and can sign nothing: activate it in Safe{Wallet} first",
                );
              }
              deployed = code !== undefined;
              return Effect.void;
            }),
          ),
    );

    const isSafe = (account: Address.Address | undefined) =>
      account === undefined || account === safe.address
        ? Effect.void
        : refuse(codes.Unauthorized, `The Safe around the page is ${safe.address}, not ${account}`);

    // --- sending ------------------------------------------------------------------

    /** Gives the calls to the owners. What it answers is no transaction hash. */
    const send = Effect.fnUntraced(function* (calls: ReadonlyArray<Call>) {
      const txs = calls.flatMap(({ data = "0x", to, value = 0n }) =>
        to ? [{ to, value: value.toString(), data }] : [],
      );
      if (txs.length < calls.length) {
        return yield* refuse(codes.InvalidParams, "A Safe deploys nothing: a call needs a `to`");
      }
      yield* ready;
      const sent = sendTransactions({ txs }, { timeout: "Infinity" });
      return (yield* Effect.mapError(sent, refusalOf)).safeTxHash;
    });

    /** When each id may be asked about again. */
    const turns = new Map<string, number>();
    /**
     * A wait asks at each block, and Safe's service counts the questions: they are 2 seconds apart.
     * An answer is never kept for the next one. The last block of a chain that stops would be
     * told what was true before it, and nothing would ask again.
     */
    const paced = (id: string) =>
      Clock.clockWith((clock) => {
        const now = clock.currentTimeMillisUnsafe();
        const turn = Math.max(now, turns.get(id) ?? now);
        turns.set(id, turn + 2_000);
        return Effect.andThen(Effect.sleep(turn - now), status(id));
      });

    const statusCodes = {
      Confirming: 100,
      Confirmed: 100,
      Executed: 200,
      Failed: 500,
      Replaced: 400,
    };

    const callsStatus = Effect.fnUntraced(function* (id: string) {
      const known = { version: "2.0.0", id, chainId: safe.chainId, atomic: true };
      if (!Schema.is(Hash.schema)(id)) {
        return yield* refuse(codes.UnknownBundleId, `${id} is no transaction of a Safe`);
      }
      const now = yield* Effect.mapError(paced(id), refusalOf);
      const code = statusCodes[now._tag];
      if (!("hash" in now)) return { ...known, status: code, receipts: [] };
      const receipt = yield* getTransactionReceipt(now.hash).pipe(
        Effect.provideService(Transport, page),
        Effect.mapError(({ message }): Refusal => ({ code: codes.InternalError, message })),
      );
      // The node may be behind the service: it is in a block when the node has its receipt.
      if (receipt === null) return { ...known, status: 100, receipts: [] };
      const outcome: "success" | "reverted" = now._tag === "Executed" ? "success" : "reverted";
      return { ...known, status: code, receipts: [{ ...receipt, status: outcome }] };
    });

    // --- signing ------------------------------------------------------------------

    /** The signature of a message once every owner it takes has signed. */
    const complete = (hash: Hash.Hash) =>
      signed(hash).pipe(
        Effect.repeat({ schedule: again, while: Option.isNone }),
        Effect.map(Option.getOrElse(() => "0x" as const)),
        Effect.mapError(refusalOf),
      );

    /** The empty signature, which a Safe says is good once it has executed the transaction that signs. */
    const executed = (safeTxHash: Hash.Hash) =>
      status(safeTxHash).pipe(
        Effect.repeat({ schedule: again, until: isOver }),
        Effect.mapError(refusalOf),
        Effect.flatMap(({ _tag }) =>
          _tag === "Executed"
            ? Effect.succeed("0x" as const)
            : refuse(codes.TransactionRejected, "The owners did not sign the message in the end"),
        ),
      );

    /** Has the owners sign, and checks that what they signed is what was asked for. */
    const sign = Effect.fnUntraced(function* (
      prompt: Effect.Effect<typeof signature.Type, SafeAppError, SafeApp>,
      digest: Hash.Hash,
    ): Effect.fn.Return<Hex.Hex, Refusal, SafeApp> {
      yield* ready;
      const answer = yield* Effect.mapError(prompt, refusalOf);
      if ("safeTxHash" in answer) return yield* executed(answer.safeTxHash);
      if (answer.messageHash !== messageHash(safe, digest)) {
        return yield* refuse(
          codes.InternalError,
          "Safe{Wallet} had the owners sign another message than the one it was given",
        );
      }
      return answer.signature ?? (yield* complete(answer.messageHash));
    });

    const personalSign = Effect.fnUntraced(function* (message: Hex.Hex) {
      const read = Result.all([textOf(message), Message.digest({ raw: message })]);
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
      serve(Wallet.sendCalls, ({ calls, capabilities, chainId, from }) =>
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
          return { id: yield* send(calls) };
        }),
      ),
      serve(Wallet.getCallsStatus, callsStatus),
      serve(Wallet.sendTransaction, ({ data, from, to, value }) =>
        Effect.andThen(isSafe(from), send([{ to, data, value }])),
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

    const run = yield* FiberSet.makeRuntimePromise<SafeApp>();
    return {
      request: ({ method, params = [] }) => {
        const answer =
          methods.get(method)?.(params) ??
          refuse(codes.UnsupportedMethod, `Safe{Wallet} does not serve ${method} to a page`);
        // A promise that rejects with an Error whose `code` is the wallet's, as EIP-1193 has it.
        return run(Effect.result(answer)).then(
          Result.match({
            // a wallet that has nothing to say says `null`
            onSuccess: (result) => result ?? null,
            onFailure: ({ code, message }) => {
              throw Object.assign(new Error(message), { code });
            },
          }),
        );
      },
      // The Safe and its chain are the same for as long as the page is open: another one reloads it.
      on: () => undefined,
      removeListener: () => undefined,
    };
  },
);
