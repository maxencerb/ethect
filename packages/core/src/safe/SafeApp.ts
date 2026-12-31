/**
 * An app opened in Safe{Wallet}: the page is in a frame, the account is the Safe around it, and
 * the owners sign in that page and not in this one.
 *
 * Two layers make the Safe a wallet of the app, which `Connection.reconnect` connects without a
 * click: `SafeApp.layer`, which speaks to the page around, and `SafeApp.wallets`, the Safe as a
 * wallet of the list. Everything else is as with any wallet, and one thing is not: what is
 * submitted waits for the owners, for a minute or for days, and what names it until then is the
 * hash they sign, which no node knows.
 *
 * | The function                       | The page around is asked                   |
 * | ---------------------------------- | ------------------------------------------ |
 * | `info`                             | `getSafeInfo`                              |
 * | `balances`                         | `getSafeBalances`                          |
 * | `status`                           | `getSafeInfo`, then `getTxBySafeTxHash`    |
 * | `changes`                          | the same, the last one every 5 to 15 s     |
 * | `signedMessage`, `signedTypedData` | `getSafeInfo`, then `getOffChainSignature` |
 *
 * When Safe's service says "cancelled", `status` and `changes` ask `rpcCall` for the logs of the Safe.
 */
import { Duration, Effect, Layer, type Option, type Result, Schedule, Stream } from "effect";
import * as Message from "../crypto/Message.ts";
import * as TypedData from "../crypto/TypedData.ts";
import { SafeAppError } from "../internal/safeAppError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
// The type of typed data and what was submitted are taken through their public modules, so that
// a declaration that names one finds the module with it.
import type * as Signer from "../signer/Signer.ts";
import type * as Tx from "../tx/Tx.ts";
import * as Answers from "./app/answers.ts";
import { around } from "./app/frame.ts";
import { make } from "./app/messages.ts";
import { SafeApp } from "./app/service.ts";
import * as Status from "./app/status.ts";
import { isOver, pause } from "./waiting.ts";
import { hash as hashOf } from "./message.ts";
import type * as Safe from "./Safe.ts";

export { SafeAppError as Error } from "../internal/safeAppError.ts";
export { type Around, SafeApp } from "./app/service.ts";
export { id, wallets } from "./app/wallets.ts";

/**
 * Who may be the page around, and how long one that the browser does not name has to say that it is
 * a Safe.
 */
export interface Options {
  /**
   * The sites that may be the page around, each with its scheme. Default:
   * `["https://app.safe.global"]`. Whoever is named here says which Safe the app works for: name
   * only sites you trust.
   */
  readonly origins?: ReadonlyArray<`https://${string}` | `http://${string}`>;
  /**
   * How long the page around has to answer, in a browser that does not say which site it is.
   * Default: 2 seconds. Chrome, Safari and Firefox 148 say it: when it is one of `origins`, there
   * is nothing to give up, and the Safe has the time it takes. Nothing but what needs the Safe
   * waits for it, and nothing waits at all when the page is not in a frame.
   */
  readonly timeout?: Duration.Input;
}

/**
 * Connects the page to the Safe{Wallet} page that shows it in a frame. On a server or in a page of
 * its own, it does nothing.
 */
export const layer = (options?: Options): Layer.Layer<SafeApp> =>
  Layer.effect(SafeApp)(Effect.suspend(() => make(around(), options)));

/** The Safe around the page. */
export interface Info extends Safe.Info {
  /**
   * Whoever looks at the page is no owner of the Safe, and may propose nothing for it:
   * Safe{Wallet} shows them each transaction, and they cannot submit it.
   */
  readonly readOnly: boolean;
}

/** The Safe around the page, as it is now: its owners, its threshold, its nonce. */
export const info: Effect.Effect<Info, SafeAppError, SafeApp> = Answers.info;

/** What a Safe has of one token. */
export interface Balance {
  /** Absent for the coin of the chain. */
  readonly token?: Address.Address;
  readonly name: string;
  readonly symbol: string;
  /** 0 for a collectible. */
  readonly decimals: number;
  readonly logo?: string;
  readonly amount: bigint;
  /** What it is worth in the currency asked for, as Safe{Wallet} writes it: `"1204.55"`. */
  readonly worth: string;
}

/**
 * What the Safe has, as Safe{Wallet} reports it, and what each token is worth in a currency,
 * `"USD"` when none is named. For amounts to decide with, read the chain.
 */
export const balances = (options?: {
  readonly currency?: string;
}): Effect.Effect<ReadonlyArray<Balance>, SafeAppError, SafeApp> =>
  Effect.map(
    Answers.balances({ currency: (options?.currency ?? "usd").toLowerCase() }),
    ({ items }) =>
      items.map(({ balance, fiatBalance, tokenInfo }) => ({
        ...(tokenInfo.type === "NATIVE_TOKEN" ? {} : { token: tokenInfo.address }),
        name: tokenInfo.name,
        symbol: tokenInfo.symbol,
        decimals: tokenInfo.decimals ?? 0,
        ...(tokenInfo.logoUri ? { logo: tokenInfo.logoUri } : {}),
        amount: balance,
        worth: fiatBalance,
      })),
  );

/**
 * Where what was submitted stands: who signed, who has not, and the transaction once there is one.
 * It is asked once and retried four times on refusal or silence. The pauses total 7.5 seconds,
 * plus the time for each answer.
 * `Replaced` is said once the node of Safe{Wallet} proves it, 10 blocks deep: Safe's service says
 * "cancelled" of a transaction that was executed a moment ago too. Until then it is `NonceUsed`.
 *
 * What another account sent fails with `Outside`: the visitor of a page in a Safe may have picked
 * another wallet. `Tx.wait` follows that one.
 */
export const status = (pending: Tx.Pending): Effect.Effect<Safe.Status, SafeAppError, SafeApp> =>
  Status.status(pending);

/** Every 5 seconds at first, and every 15 in the end. */
const slowing = Schedule.spaced("5 seconds").pipe(
  Schedule.modifyDelay(({ elapsed }) => Effect.succeed(Duration.millis(pause(elapsed, 5_000)))),
);

/**
 * Where what was submitted stands now, then each time it changes: an owner signs, someone
 * executes it. Asked again every 5 seconds, then every 15 once it has been some minutes, or as often as
 * `interval` says. It ends with the last state: executed, failed or replaced.
 *
 * It goes on when Safe{Wallet} cannot say, and asks less and less often, down to once a minute: an
 * outage of its service passes. It says the same of a transaction an owner deleted, which has no
 * last state. So it fails when the page is in no Safe, when another account sent it, or when an
 * answer cannot be read.
 */
export const changes = (
  pending: Tx.Pending,
  options?: { readonly interval?: Duration.Input },
): Stream.Stream<Safe.Status, SafeAppError, SafeApp> =>
  Stream.fromEffect(Status.known(pending)).pipe(
    Stream.flatMap((safeTxHash) =>
      Stream.fromEffectSchedule(
        Status.persistently(Status.safeOf(pending), safeTxHash),
        options?.interval === undefined ? slowing : Schedule.spaced(options.interval),
      ),
    ),
    Stream.changes,
    Stream.takeUntil(isOver),
  );

/** The signature of a digest, which the Safe knows by a hash of its own. */
const signature = (digest: Result.Result<Hash.Hash, { readonly message: string }>) =>
  Effect.fromResult(digest).pipe(
    Effect.mapError(
      ({ message }) =>
        new SafeAppError({
          reason: { _tag: "Refused" },
          message: `This can be signed by nobody: ${message}`,
        }),
    ),
    Effect.flatMap((hash) =>
      Answers.identity.pipe(
        Effect.flatMap(Answers.versioned),
        Effect.flatMap((safe) => Answers.signed(hashOf(safe, hash))),
      ),
    ),
  );

/**
 * The signature of a message the owners were asked for before: by this page, or by the one before
 * a reload. `None` while an owner is missing. Safe{Wallet} says nothing then, so that answer
 * takes 5 seconds.
 *
 * An owner who signs and closes the window before the others have signed gives
 * `Signer.Rejected`, and the signature is kept in the Safe: this is where the whole of it is found.
 */
export const signedMessage = (
  message: string,
): Effect.Effect<Option.Option<Hex.Hex>, SafeAppError, SafeApp> =>
  signature(Message.digest(message));

/** {@link signedMessage}, for typed data. */
export const signedTypedData = (
  data: Signer.TypedData,
): Effect.Effect<Option.Option<Hex.Hex>, SafeAppError, SafeApp> =>
  signature(TypedData.digest(data));
