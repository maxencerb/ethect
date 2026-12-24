/**
 * A session as an EIP-1193 provider.
 *
 * | Request                                      | Answered by                                  |
 * | -------------------------------------------- | -------------------------------------------- |
 * | `eth_accounts`, `eth_requestAccounts`        | the session: the accounts on its chain       |
 * | `eth_chainId`                                | the session                                  |
 * | `wallet_switchEthereumChain`                 | the session, for a chain that was approved   |
 * | `wallet_getCapabilities`                     | the session, when the wallet said it there   |
 * | a method the wallet approved                 | the wallet, in 15 minutes at most            |
 *
 * | What stops a request                         | Code                                         |
 * | -------------------------------------------- | -------------------------------------------- |
 * | the person refused (5000 to 5003 of a wallet)| 4001                                         |
 * | the wallet did not approve the method        | 4200                                         |
 * | the wallet approved no account on the chain  | 4902                                         |
 * | the session is over, or the relay is away    | 4900                                         |
 * | the wallet did not answer in time            | -32603                                       |
 * | any other error of the wallet                | as it is                                     |
 */
import {
  Clock,
  type Context,
  DateTime,
  Effect,
  Exit,
  Cause,
  Stream,
  SubscriptionRef,
} from "effect";
import * as Address from "@ethect/core/Address";
import * as Signer from "@ethect/core/Signer";
import type { WalletConnectError } from "../protocol/errors.ts";
import * as Messages from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import type * as Sessions from "../protocol/sessions.ts";
import type { RelayError } from "../relay/errors.ts";
import { codes, listeners, ProviderError } from "./provider.ts";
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
    error.data,
  );

const failed = (method: string) => (error: Messages.Refusal | WalletConnectError | RelayError) =>
  error._tag === "Refusal"
    ? refused(method)(error)
    : new ProviderError(codes.disconnected, error.message);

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

  const current = Effect.suspend(() => {
    const record = SubscriptionRef.getUnsafe(live.record);
    return record === undefined ? Effect.fail(over()) : Effect.succeed(record);
  });

  /** Asks the wallet, on a chain, and waits for the person. */
  const ask = Effect.fnUntraced(function* (method: string, params: unknown, chainId: number) {
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const answer = yield* sessions.ask(live, "wc_sessionRequest", {
      request: {
        method,
        params: readable(method, params),
        expiryTimestamp: now + Messages.REQUEST_TTL,
      },
      chainId: Namespaces.nameOf(chainId),
    });
    return yield* Effect.timeoutOrElse(answer, {
      duration: Messages.REQUEST_TTL * 1000,
      orElse: () =>
        Effect.fail(
          new Messages.Refusal({
            message: `The wallet did not answer ${method} in 15 minutes, and has dropped it: ask again`,
          }),
        ),
    });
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
      return yield* Effect.mapError(ask(method, params, chainId), failed(method));
    });

  const isOn = (chainId: number) =>
    SubscriptionRef.changes(live.record).pipe(
      Stream.filter((record) => record === undefined || record.chainId === chainId),
      Stream.runHead,
      Effect.timeoutOption("5 seconds"),
      Effect.andThen(current),
      Effect.map((record) => record.chainId === chainId),
    );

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
    const { chainId: now, grants } = yield* current;
    if (Namespaces.chainsOf(grants).includes(chainId)) {
      yield* sessions.change(live, Record.movedTo(chainId));
      return null;
    }
    if (!Namespaces.allows(grants, now, "wallet_switchEthereumChain")) {
      return yield* Effect.fail(
        new ProviderError(
          codes.unknownChain,
          `The wallet approved no account on chain ${chainId}. Connect again with this chain in \`chains\``,
        ),
      );
    }
    yield* Effect.mapError(
      ask("wallet_switchEthereumChain", params, now),
      failed("wallet_switchEthereumChain"),
    );
    yield* sessions.change(live, Record.movedTo(chainId));
    // The wallet moved: it approves an account on that chain in a message of its own.
    if (yield* isOn(chainId)) return null;
    return yield* Effect.fail(
      new ProviderError(
        codes.internal,
        `The wallet moved to chain ${chainId}, and approved no account on it. Connect again with this chain in \`chains\``,
      ),
    );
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
      ? yield* forward("wallet_getCapabilities", params)
      : Object.fromEntries(known);
  });

  const answer = (method: string, params: unknown): Effect.Effect<unknown, ProviderError> => {
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return Effect.match(current, {
          onFailure: () => [],
          onSuccess: (record) => Record.accountsOf(record).map(Address.checksum),
        });
      case "eth_chainId":
        return Effect.map(current, ({ chainId }) => quantity(chainId));
      case "wallet_switchEthereumChain":
        return switchTo(params);
      case "wallet_getCapabilities":
        return capabilities(params);
      default:
        return forward(method, params);
    }
  };

  const provider = {
    // A page gives up a request by not reading its answer: a wallet cannot be told to stop asking.
    request: ({ method, params }: { readonly method: string; readonly params?: unknown }) =>
      Effect.runPromiseExitWith(context)(answer(method, params)).then((exit) => {
        if (Exit.isSuccess(exit)) return exit.value;
        throw Cause.squash(exit.cause);
      }),
    on,
    removeListener,
  };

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
