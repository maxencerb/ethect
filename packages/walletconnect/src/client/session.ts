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
 * | a method the wallet approved                 | the wallet, in 15 minutes at most, or until  |
 * |                                              | the program that asks gives up: `Deadline`   |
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
 * other failure of ours is of a request nobody got, and has `sent: false` in its `data`.
 */
import {
  Array as Arr,
  Cache,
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
import { Deadline } from "@ethect/core/Eip1193";
import * as Signer from "@ethect/core/Signer";
import * as Channel from "../protocol/channel.ts";
import { WalletConnectError } from "../protocol/errors.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import { quantity } from "../protocol/quantity.ts";
import * as Read from "../protocol/read.ts";
import * as Sessions from "../protocol/sessions.ts";
import { codes, failure, make as provided, type Rejection, unsent } from "./provider.ts";
import * as Record from "./record.ts";
import type { Session } from "./service.ts";

/** A session, and what tells its listeners that it changed. */
export interface Live {
  readonly session: Session;
  readonly changed: (before: Record.Record, after: Record.Record | undefined) => void;
  /** An event of the wallet that changes nothing here. */
  readonly emit: (event: string, payload: unknown) => void;
}

/** What asks a session on a chain it may have left: the one the app was told as it asked. */
export interface Asked {
  readonly chain: () => number | undefined;
  readonly ask: (
    method: string,
    params: unknown,
    chainId: number | undefined,
  ) => Effect.Effect<unknown, Rejection>;
  /** Whether its wallet can hear it. It is logged once when it cannot. */
  readonly speaks: Effect.Effect<boolean>;
  /** The ids of the requests that wait for the person in their wallet, the latest last. */
  readonly prompts: SubscriptionRef.SubscriptionRef<ReadonlyArray<number>>;
}
/**
 * For the wallet of a list: it reads the store before it knows which session to ask, and shows the
 * link to what waits on the phone.
 */
export const asked = new WeakMap<Session, Asked>();

/** What the listeners of `disconnect` are given: an `Error`, as EIP-1193 has it. */
const over = () =>
  Object.assign(new Error("This WalletConnect session is over: connect again"), {
    code: codes.disconnected,
  });

/** The code of the ecosystem that each code of WalletConnect stands for. */
const meaning = (code: number | undefined): number => {
  if (code === undefined) return codes.internal;
  if (code >= 5000 && code <= 5003) return codes.rejected;
  if (code === 3001 || code === 5101 || code === 10001) return codes.unsupported;
  if (code === 5100) return codes.unknownChain;
  return code === 6000 ? codes.disconnected : code;
};

const refused =
  (method: string) =>
  ({ code, data, message }: Messages.Refusal): Rejection => ({
    code: meaning(code),
    message: message === "" ? `The wallet refused ${method}, and did not say why` : message,
    data,
  });

/**
 * What only reads the wallet: nobody is asked, so the phone is not woken, and the relay keeps the
 * question for the shortest time it takes.
 */
const READS = new Set(["wallet_getCallsStatus", "wallet_getCapabilities"]);
/** What gives a signature and sends nothing: whoever gives up on one has nothing to look for. */
const SIGNATURES = new Set(["personal_sign", "eth_signTypedData_v4"]);
/** The shortest time a relay keeps a message, in seconds. */
const READ_TTL = 5 * 60;
/** How many answers of each of them are kept: those asked for last. */
const KEPT = 100;

/**
 * Typed data as every wallet can read it. The reader of the official SDK looks for integers of 17
 * digits or more in the whole message, inside its texts too, and a wallet never sees a message
 * where it finds one.
 */
const readable = (method: string, params: unknown): unknown =>
  method.startsWith("eth_signTypedData") && Array.isArray(params)
    ? params.map((param) => (typeof param === "string" ? Read.quoted(param) : param))
    : (params ?? []);

export const make = Effect.fnUntraced(function* (
  sessions: Sessions.Sessions<Record.Record>,
  live: Sessions.Session<Record.Record>,
  { app, peer }: Record.Record,
  context: Context.Context<never>,
): Effect.fn.Return<Live> {
  const current = Effect.mapError(sessions.current(live), (error) => failure(error));
  const prompts = yield* SubscriptionRef.make<ReadonlyArray<number>>([]);

  /** The answer of a request that went out cannot come any more, or did not come in time. */
  const unanswered = (method: string, within: string, error: Messages.Refusal) =>
    Effect.gen(function* () {
      if (error !== Channel.late && error !== Channel.over) return refused(method)(error);
      const state = yield* Effect.result(sessions.current(live));
      const why =
        error === Channel.late
          ? `The wallet did not answer ${method} ${within}`
          : Result.isFailure(state) && state.failure.reason._tag === "Closed"
            ? `This WalletConnect layer was closed before the wallet answered ${method}. Keep it open with a ManagedRuntime`
            : `The session ended before the wallet answered ${method}`;
      return failure(
        new WalletConnectError({
          reason: { _tag: "NoAnswer" },
          message: READS.has(method) ? why : `${why}. The wallet may have it: look in it first`,
        }),
        error === Channel.late ? codes.internal : codes.disconnected,
      );
    });

  /** Asks the wallet, on a chain, and waits for the person. */
  const ask = Effect.fnUntraced(function* (method: string, params: unknown, chainId: number) {
    const reads = READS.has(method);
    const now = yield* Clock.currentTimeMillis;
    const longest = now + (reads ? READ_TTL : Messages.REQUEST_TTL) * 1000;
    // what only reads is shared by all who ask it, whenever each of them gives up
    const deadline = reads ? undefined : yield* Deadline;
    const until = Math.min(longest, deadline ?? longest);
    const expiryTimestamp = Math.floor(until / 1000);
    if (expiryTimestamp * 1000 <= now) {
      // less than a second is left: who waits for a signature reads that its own limit was over
      if (SIGNATURES.has(method)) yield* Effect.sleep("1 second");
      return yield* Effect.fail({
        code: codes.internal,
        message: `The time limit was over before ${method} was sent to the wallet: nothing was sent`,
        data: unsent,
      });
    }
    const id = yield* sessions.nextId;
    const answer = yield* sessions
      .ask(
        live,
        "wc_sessionRequest",
        {
          request: { method, params: readable(method, params), expiryTimestamp },
          chainId: Namespaces.nameOf(chainId),
        },
        {
          id,
          until,
          // the relay may keep it for longer than it is good: the wallet reads `expiryTimestamp`
          ttl: Math.max(READ_TTL, Math.ceil((until - now) / 1000)),
          prompt: !reads,
        },
      )
      .pipe(
        Effect.mapError((error) =>
          error._tag === "Refusal" ? refused(method)(error) : failure(error),
        ),
      );
    const waited = reads
      ? answer
      : Effect.acquireUseRelease(
          SubscriptionRef.update(prompts, Arr.append(id)),
          () => answer,
          () => SubscriptionRef.update(prompts, (all) => all.filter((open) => open !== id)),
        );
    return yield* Effect.catch(waited, (error) =>
      Effect.flatMap(
        unanswered(
          method,
          until < longest
            ? "before the time limit was over"
            : `in ${reads ? READ_TTL / 60 : Messages.REQUEST_TTL / 60} minutes`,
          error,
        ),
        Effect.fail,
      ),
    );
  });

  const forward = (method: string, params: unknown, from?: number) =>
    Effect.gen(function* () {
      // The chain the app is on as it asks. What is read next may move the session, and a payment
      // made for one chain must not leave for another.
      const { chainId } = from === undefined ? yield* current : { chainId: from };
      // An end the wallet said while this page was away is read first: then nothing is sent, and it
      // is said so. Read once the request is out, it would leave a payment in doubt.
      if (!READS.has(method)) {
        yield* Effect.mapError(sessions.catchUp(live), (error) => failure(error));
      }
      const { grants } = yield* current;
      if (!Namespaces.allows(grants, chainId, method)) {
        return yield* Effect.fail({
          code: codes.unsupported,
          message: `The wallet did not approve ${method} on chain ${chainId}. An app asks for its methods in \`methods\` when it connects, and a node is asked through a transport`,
        });
      }
      return yield* ask(method, params, chainId);
    });

  /**
   * What a method that reads gave, by its params: several who ask the same wait for one answer,
   * and it is asked again once `lasts` is over.
   */
  const kept = (
    method: string,
    lasts: (exit: Exit.Exit<unknown, Rejection>) => Duration.Input,
  ): Effect.Effect<Cache.Cache<string, unknown, Rejection>> =>
    Cache.makeWith((params: string) => forward(method, JSON.parse(params)), {
      capacity: KEPT,
      requireServicesAt: "lookup",
      timeToLive: lasts,
    });
  const statuses = yield* kept("wallet_getCallsStatus", () => "5 seconds");
  const abilities = yield* kept("wallet_getCapabilities", (exit) =>
    Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
  );

  const switchTo = Effect.fnUntraced(function* (params: unknown) {
    const [asked] = Array.isArray(params) ? (params as ReadonlyArray<unknown>) : [];
    const chainId = Namespaces.chainOf(Read.fields(asked)["chainId"]);
    if (chainId === undefined) {
      return yield* Effect.fail({
        code: codes.invalidParams,
        message: "wallet_switchEthereumChain needs a chainId, in hex",
      });
    }
    // The wallet is not asked: many take it, show nothing, and approve no account there. Core reads
    // 4902 as a chain to offer to the wallet, and says so in place of these words: this is 4901.
    if (!Namespaces.chainsOf((yield* current).grants).includes(chainId)) {
      return yield* Effect.fail({
        code: codes.chainDisconnected,
        message: `The wallet approved no account on chain ${chainId}. Connect again with this chain in \`chains\``,
      });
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
      ? yield* Cache.get(abilities, JSON.stringify(params ?? []))
      : Object.fromEntries(known);
  });

  const answer = (
    method: string,
    params: unknown,
    chainId?: number,
  ): Effect.Effect<unknown, Rejection> => {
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
        return Cache.get(statuses, JSON.stringify(params ?? []));
      default:
        return forward(method, params, chainId);
    }
  };

  const { emit, provider } = provided(context, answer);

  let isSaid = false;
  // whatever else is wrong with it is said by its requests
  const speaks = Effect.catch(Effect.as(sessions.speaking(live), true), (error) => {
    if (error !== Sessions.deaf) return Effect.succeed(true);
    const log = isSaid ? Effect.void : Effect.logWarning(error.message);
    isSaid = true;
    return Effect.as(log, false);
  });

  const session: Session = {
    ...provider,
    topic: live.topic,
    peer,
    ...(app === undefined ? {} : { app }),
    get: Effect.sync(() => {
      const record = SubscriptionRef.getUnsafe(live.record);
      return record === undefined
        ? { accounts: [], methods: [], events: [], expiresAt: DateTime.makeUnsafe(0) }
        : Record.approvedOf(record);
    }),
    signer: Signer.wallet(provider),
    disconnect: sessions.end(live),
  };
  asked.set(session, {
    chain: () => SubscriptionRef.getUnsafe(live.record)?.chainId,
    ask: answer,
    speaks,
    prompts,
  });

  return {
    session,
    emit,
    changed: (before, after) => {
      // what the wallet can do goes with what it approved
      if (after?.grants !== before.grants) {
        Effect.runSync(
          Effect.andThen(Cache.invalidateAll(statuses), Cache.invalidateAll(abilities)),
        );
      }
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
});
