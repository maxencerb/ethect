/**
 * A session as an EIP-1193 provider.
 *
 * | Request                                      | Answered by                                  |
 * | -------------------------------------------- | -------------------------------------------- |
 * | `eth_accounts`, `eth_requestAccounts`        | the session: the accounts on its chain       |
 * | `eth_chainId`                                | the session                                  |
 * | `wallet_switchEthereumChain`                 | the session                                  |
 * | `wallet_getCapabilities`                     | the session, when the wallet said it there.  |
 * |                                              | Else the wallet, once: its answer is kept    |
 * | `wallet_getCallsStatus`                      | the wallet, once in 5 seconds for each batch |
 * | a method the wallet approved                 | the wallet, in 15 minutes at most            |
 *
 * | What stops a request                         | Code                                         |
 * | -------------------------------------------- | -------------------------------------------- |
 * | the person refused (5000 to 5003 of a wallet)| 4001                                         |
 * | the wallet did not approve the method        | 4200                                         |
 * | a switch to a chain that was not approved    | 4901                                         |
 * | the session is over, or the relay is away    | 4900                                         |
 * | the wallet did not answer in time            | -32603                                       |
 * | any other error of the wallet                | as it is                                     |
 *
 * A request that was sent and has no answer may have been done: what it fails with says so. Every
 * other failure of ours is of a request nobody got.
 */
import {
  Clock,
  type Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Result,
  SubscriptionRef,
} from "effect";
import * as Address from "@ethect/core/Address";
import * as Signer from "@ethect/core/Signer";
import * as Channel from "../protocol/channel.ts";
import { WalletConnectError } from "../protocol/errors.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import type * as Sessions from "../protocol/sessions.ts";
import { answering, codes, failure, listeners, ProviderError } from "./provider.ts";
import * as Record from "./record.ts";
import type { Session } from "./service.ts";

/** A session, and what tells its listeners that it changed. */
export interface Live {
  readonly session: Session;
  readonly changed: (before: Record.Record, after: Record.Record | undefined) => void;
  /** An event of the wallet that changes nothing here. */
  readonly emit: (event: string, payload: unknown) => void;
}

const quantity = (value: number) => `0x${value.toString(16)}`;

const over = () =>
  new ProviderError(codes.disconnected, "This WalletConnect session is over: connect again");

/** The code of the ecosystem that each code of WalletConnect stands for. */
const meaning = (code: number | undefined): number => {
  if (code === undefined) return codes.internal;
  if (code >= 5000 && code <= 5003) return codes.rejected;
  if (code === 3001 || code === 5101 || code === 10001) return codes.unsupported;
  if (code === 5100) return codes.unknownChain;
  return code === 6000 ? codes.disconnected : code;
};

const refused = (method: string) => (error: Messages.Refusal) =>
  new ProviderError(
    meaning(error.code),
    error.message === "" ? `The wallet refused ${method}, and did not say why` : error.message,
    { data: error.data },
  );

/**
 * What only reads the wallet: nobody is asked, so the phone is not woken, and the relay keeps the
 * question for the shortest time it takes.
 */
const READS = new Set(["wallet_getCallsStatus", "wallet_getCapabilities"]);
const READ_TTL = 5 * 60;

/** A text of JSON, or a number of it. */
const TOKENS = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/**
 * Typed data as every wallet can read it. The reader of the official SDK looks for integers of 17
 * digits or more in the whole message, inside its texts too, and a wallet never sees a message
 * where it finds one. Such an integer is written between quotes, which means the same.
 */
const quoted = (json: string): string =>
  json.replace(TOKENS, (found) => (/^-?\d{16,}$/.test(found) ? `"${found}"` : found));

const readable = (method: string, params: unknown): unknown =>
  method.startsWith("eth_signTypedData") && Array.isArray(params)
    ? params.map((param) => (typeof param === "string" ? quoted(param) : param))
    : (params ?? []);

export const make = (
  sessions: Sessions.Sessions<Record.Record>,
  live: Sessions.Session<Record.Record>,
  peer: Session["peer"],
  context: Context.Context<never>,
): Live => {
  const { emit, on, removeListener } = listeners();

  const current = Effect.mapError(sessions.current(live), (error) => failure(error));

  /** The answer of a request that went out cannot come any more, or did not come in time. */
  const unanswered = (method: string, minutes: number, error: Messages.Refusal) =>
    Effect.gen(function* () {
      if (error !== Channel.late && error !== Channel.over) return refused(method)(error);
      const state = yield* Effect.result(sessions.current(live));
      const why =
        error === Channel.late
          ? `The wallet did not answer ${method} in ${minutes} minutes`
          : Result.isFailure(state) && state.failure.reason === "Closed"
            ? `This WalletConnect layer was closed before the wallet answered ${method}. Keep it open with a ManagedRuntime`
            : `The session ended before the wallet answered ${method}`;
      return failure(
        new WalletConnectError({
          reason: "NoAnswer",
          message: READS.has(method) ? why : `${why}. The wallet may have it: look in it first`,
        }),
        error === Channel.late ? codes.internal : codes.disconnected,
      );
    });

  /** Asks the wallet, on a chain, and waits for the person. */
  const ask = Effect.fnUntraced(function* (method: string, params: unknown, chainId: number) {
    const ttl = READS.has(method) ? READ_TTL : Messages.REQUEST_TTL;
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const answer = yield* sessions
      .ask(
        live,
        "wc_sessionRequest",
        {
          request: { method, params: readable(method, params), expiryTimestamp: now + ttl },
          chainId: Namespaces.nameOf(chainId),
        },
        { ttl, prompt: !READS.has(method) },
      )
      .pipe(
        Effect.mapError((error) =>
          error._tag === "Refusal" ? refused(method)(error) : failure(error),
        ),
      );
    return yield* Effect.catch(answer, (error) =>
      Effect.flatMap(unanswered(method, ttl / 60, error), Effect.fail),
    );
  });

  const forward = (method: string, params: unknown) =>
    Effect.gen(function* () {
      const { chainId, grants } = yield* current;
      if (!Namespaces.allows(grants, chainId, method)) {
        return yield* Effect.fail(
          new ProviderError(
            codes.unsupported,
            `The wallet did not approve ${method} on chain ${chainId}. An app asks for its methods in \`methods\` when it connects, and a node is asked through a transport`,
          ),
        );
      }
      return yield* ask(method, params, chainId);
    });

  /** The questions that read, by what they ask: several who ask the same wait for one answer. */
  const questions = new Map<string, Effect.Effect<unknown, ProviderError>>();

  /** Asks once for all who ask the same, and again once `lasts` is over. */
  const once = Effect.fnUntraced(function* (
    method: string,
    params: unknown,
    lasts: (exit: Exit.Exit<unknown, ProviderError>) => Duration.Input,
  ) {
    const key = JSON.stringify([method, params]);
    const asking = yield* Effect.cachedWithTTL(forward(method, params), lasts);
    const question = questions.get(key) ?? asking;
    questions.set(key, question);
    return yield* question;
  });

  const switchTo = Effect.fnUntraced(function* (params: unknown) {
    const [asked] = Array.isArray(params) ? (params as ReadonlyArray<unknown>) : [];
    const chainId = Namespaces.chainOf(Read.fields(asked)["chainId"]);
    if (chainId === undefined) {
      return yield* Effect.fail(
        new ProviderError(
          codes.invalidParams,
          "wallet_switchEthereumChain needs a chainId, in hex",
        ),
      );
    }
    // The wallet is not asked: many take it, show nothing, and approve no account there. Core reads
    // 4902 as a chain to offer to the wallet, and says so in place of these words: this is 4901.
    if (!Namespaces.chainsOf((yield* current).grants).includes(chainId)) {
      return yield* Effect.fail(
        new ProviderError(
          codes.chainDisconnected,
          `The wallet approved no account on chain ${chainId}. Connect again with this chain in \`chains\``,
        ),
      );
    }
    yield* sessions.change(live, Record.movedTo(chainId));
    return null;
  });

  const capabilities = Effect.fnUntraced(function* (params: unknown) {
    const record = yield* current;
    const [address, chains] = Array.isArray(params) ? (params as ReadonlyArray<unknown>) : [];
    const asked = Array.isArray(chains) ? chains.flatMap((it) => Namespaces.chainOf(it) ?? []) : [];
    const chainIds = asked.length === 0 ? Namespaces.chainsOf(record.grants) : asked;
    const known = chainIds.flatMap((chainId) => {
      const said = Record.capabilitiesOf(record, Read.text(address), chainId);
      return said === undefined ? [] : [[quantity(chainId), said] as const];
    });
    return known.length === 0
      ? yield* once("wallet_getCapabilities", params, (exit) =>
          Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
        )
      : Object.fromEntries(known);
  });

  const answer = (method: string, params: unknown): Effect.Effect<unknown, ProviderError> => {
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return Effect.map(current, (record) => Record.accountsOf(record).map(Address.checksum));
      case "eth_chainId":
        return Effect.map(current, ({ chainId }) => quantity(chainId));
      case "wallet_switchEthereumChain":
        return switchTo(params);
      case "wallet_getCapabilities":
        return capabilities(params);
      case "wallet_getCallsStatus":
        return once(method, params, () => "5 seconds");
      default:
        return forward(method, params);
    }
  };

  const provider = { request: answering(context, answer), on, removeListener };

  return {
    session: {
      ...provider,
      topic: live.topic,
      peer,
      get: Effect.sync(() => {
        const record = SubscriptionRef.getUnsafe(live.record);
        return record === undefined
          ? { accounts: [], methods: [], events: [], expiresAt: DateTime.makeUnsafe(0) }
          : Record.approvedOf(record);
      }),
      signer: Signer.wallet(provider),
      disconnect: sessions.end(live),
    },
    emit,
    changed: (before, after) => {
      // what the wallet can do goes with what it approved
      if (after?.grants !== before.grants) questions.clear();
      if (after === undefined) {
        emit("accountsChanged", []);
        return emit("disconnect", over());
      }
      if (after.chainId !== before.chainId) emit("chainChanged", quantity(after.chainId));
      const accounts = Record.accountsOf(after);
      if (accounts.join() !== Record.accountsOf(before).join()) {
        emit("accountsChanged", accounts.map(Address.checksum));
      }
    },
  };
};
