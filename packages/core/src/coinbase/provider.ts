/**
 * The wallet as an EIP-1193 provider: where each request is answered.
 *
 * ```text
 * here      eth_accounts, eth_chainId, net_version, eth_coinbase, wallet_getCapabilities,
 *           eth_requestAccounts while an account is connected, wallet_disconnect,
 *           wallet_switchEthereumChain to a chain the wallet named
 * popup     what the person decides: connecting, signing, sending, another chain
 * node      every other method, `wallet_getCallsStatus` with them: a POST to the node the wallet
 *           named for the chain
 * 4200      eth_sign, eth_signTypedData_v2, eth_subscribe, eth_unsubscribe, a call without `to`,
 *           a transaction with a nonce, gas, fees or an access list: the wallet decides them
 * 4100      what needs an account, before one is connected
 *
 * in the popup, `eth_requestAccounts` is a handshake, then `wallet_connect`
 * an answer with 4100, anywhere: the wallet does not know this page any more. The keys and the
 * account are dropped, and `accountsChanged` is []
 * ```
 */
import { Effect, Option, Predicate, Result, Schema, Semaphore } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import { codes } from "../internal/rpcCodes.ts";
import type * as Address from "../primitives/Address.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Wallet from "../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { layer as http } from "../transport/http.ts";
import type { Params } from "../transport/jsonRpc.ts";
import { Transport } from "../transport/service.ts";
import {
  type Failure,
  internal,
  rejected,
  sent,
  thrown,
  unauthorized,
  unsupported,
} from "./failures.ts";
import { type Kept, nodeOf, none, type Session } from "./kept.ts";
import * as Protocol from "./protocol.ts";
import * as Sealing from "./sealing.ts";
import type { Conversation, Windows } from "./windows.ts";

interface Request {
  readonly method: string;
  readonly params?: unknown;
}

/** What the person decides. */
const PERSON = new Set([
  "eth_requestAccounts",
  "wallet_connect",
  "personal_sign",
  "personal_ecRecover",
  "eth_ecRecover",
  "eth_signTypedData",
  "eth_signTypedData_v1",
  "eth_signTypedData_v3",
  "eth_signTypedData_v4",
  "eth_signTransaction",
  "eth_sendTransaction",
  "wallet_sendCalls",
  "wallet_showCallsStatus",
  "wallet_sign",
  "wallet_switchEthereumChain",
  "wallet_addEthereumChain",
  "wallet_watchAsset",
  "wallet_grantPermissions",
  "wallet_addSubAccount",
]);

const CONNECTS = new Set(["eth_requestAccounts", "wallet_connect"]);

/** What this wallet does not have. */
const ABSENT = new Set(["eth_sign", "eth_signTypedData_v2", "eth_subscribe", "eth_unsubscribe"]);

const gone = rejected("The app disconnected the wallet before it answered");

/** What a transaction may say: the wallet decides the rest of it. */
const FIELDS = new Set(["from", "to", "data", "input", "value", "chainId", "type"]);

const hex = (id: number) => `0x${id.toString(16)}`;

const first = (params: unknown): unknown => (Array.isArray(params) ? params[0] : undefined);

const set = (value: unknown): ReadonlyArray<string> =>
  Predicate.isObject(value)
    ? Object.entries(value).flatMap(([key, field]) => (field == null ? [] : [key]))
    : [];

/** Why the wallet cannot do what was asked, before it is asked. */
const refusal = ({ method, params }: Request): Failure | undefined => {
  if (ABSENT.has(method)) return unsupported(`Coinbase Wallet does not have the method ${method}`);
  const asked = first(params);
  const calls =
    method === "eth_sendTransaction"
      ? [asked]
      : method === "wallet_sendCalls" && Predicate.hasProperty(asked, "calls")
        ? asked.calls
        : [];
  if (Array.isArray(calls) && calls.some((call) => !set(call).includes("to"))) {
    return unsupported("Coinbase Wallet does not send a call without `to`: it creates no contract");
  }
  const stray =
    method === "eth_sendTransaction" ? set(asked).find((field) => !FIELDS.has(field)) : undefined;
  return stray === undefined
    ? undefined
    : unsupported(`Coinbase Wallet decides \`${stray}\` itself: a transaction cannot set it`);
};

const switched = Schema.decodeUnknownOption(Wallet.switchEthereumChain.params);
const accountsIn = Schema.decodeUnknownOption(Wallet.connect.result);
const filtered = Schema.decodeUnknownOption(Wallet.getCapabilities.params);
const idOf = Schema.decodeUnknownOption(Quantity.numberSchema);
const writtenAccounts = Schema.encodeSync(Wallet.accounts.result);

/** The chain a request asks to go to, when that is what it asks. */
const chainAsked = ({ method, params }: Request): number | undefined =>
  method === "wallet_switchEthereumChain"
    ? Option.getOrUndefined(Option.map(switched(params), ([{ chainId }]) => chainId))
    : undefined;

/** What the wallet can do, on the chains asked for, and on every chain: `0x0`. */
const capabilities = (
  { accounts, capabilities }: Session,
  params: unknown,
): Effect.Effect<unknown, Failure> =>
  Option.match(filtered(params), {
    onNone: () =>
      Effect.fail({ code: codes.InvalidParams, message: "Expected [address, chains?]" }),
    onSome: ([account, chains]) => {
      if (!accounts.includes(account)) {
        return Effect.fail(unauthorized(`The account ${account} is not connected`));
      }
      const wanted = ([key]: readonly [string, unknown]) => {
        const id = Option.getOrUndefined(idOf(key));
        return id !== undefined && (chains === undefined || id === 0 || chains.includes(id));
      };
      return Effect.succeed(Object.fromEntries(Object.entries(capabilities).filter(wanted)));
    },
  });

/** An emitter as a provider has one. A listener that throws keeps no other from being told. */
export const emitter = () => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    on: (event: string, listener: (payload: unknown) => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event: string, listener: (payload: unknown) => void) => {
      listeners.get(event)?.delete(listener);
    },
    emit: (event: string, payload: unknown) => {
      // a copy: a listener may add one, or remove itself
      const told = Array.from(listeners.get(event) ?? []);
      for (const listener of told) {
        Result.try(() => listener(payload));
      }
    },
  };
};
export type Emitter = ReturnType<typeof emitter>;

/** What a change of the session is to who listens to the provider. */
export const told =
  (events: Emitter) =>
  (before: Session, after: Session): void => {
    if (before.accounts.join() !== after.accounts.join()) {
      events.emit("accountsChanged", writtenAccounts(after.accounts));
      if (after.accounts.length === 0) return;
    }
    if (before.chain !== after.chain) events.emit("chainChanged", hex(after.chain));
  };

export const make = Effect.fnUntraced(function* (options: {
  readonly chains: ReadonlyArray<number>;
  readonly first: number;
  readonly kept: Kept;
  readonly windows: Windows;
  readonly events: Emitter;
}): Effect.fn.Return<
  { readonly provider: Eip1193.Provider; readonly disconnect: Effect.Effect<void> },
  never,
  HttpClient.HttpClient
> {
  const { events, kept, windows } = options;
  const context = yield* Effect.context<HttpClient.HttpClient>();
  const oneHandshake = Semaphore.makeUnsafe(1).withPermits(1);

  /** How many times the app disconnected: an answer from before the last one changes nothing. */
  let left = 0;

  const forget = kept.update(() => none(options.first));

  /** Keeps what an answer brought, unless the app disconnected since `then`. */
  const keep = (
    then: number,
    change: (session: Session) => Session,
  ): Effect.Effect<void, Failure> =>
    Effect.suspend(() => (then === left ? kept.update(change) : Effect.fail(gone)));

  /** Fails with what the wallet refused. A page it does not know any more is told so. */
  const refused = (error: unknown): Effect.Effect<never, Failure> => {
    const failure = sent(error);
    return Effect.andThen(
      failure.code === codes.Unauthorized ? forget : Effect.void,
      Effect.fail(failure),
    );
  };

  /** Opens an answer, and learns what the wallet says beside it. */
  const read = Effect.fnUntraced(function* (
    then: number,
    answer: Protocol.Answer,
    secret: CryptoKey,
    learn: (session: Session) => Session = (session) => session,
  ): Effect.fn.Return<unknown, Failure> {
    if ("failure" in answer.content) return yield* refused(answer.content.failure);
    const opened = Option.getOrUndefined(
      Protocol.opened(yield* Sealing.open(secret, answer.content.encrypted)),
    );
    if (opened === undefined) {
      return yield* Effect.fail(internal("The wallet answered what is not of its protocol"));
    }
    const { data, result } = opened;
    const { capabilities, chains } = data ?? {};
    yield* keep(then, (session) => ({
      ...learn(session),
      ...(chains === undefined ? {} : { chains: Protocol.nodes(chains) }),
      ...(capabilities === undefined ? {} : { capabilities }),
    }));
    return "error" in result ? yield* refused(result.error) : result.value;
  });

  /** The keys of the page, and the secret it shares with the wallet: asked of it when there is none. */
  const agreed = (then: number, window: Conversation, connecting: boolean) =>
    oneHandshake(
      Effect.gen(function* () {
        const session = kept.now();
        if (session.keys !== undefined && session.wallet !== undefined && !connecting) {
          return {
            keys: session.keys,
            secret: yield* Sealing.secret(session.keys, session.wallet),
          };
        }
        const keys = session.keys ?? (yield* Sealing.generate);
        const answer = yield* window.ask(keys.public, Protocol.handshake);
        if ("failure" in answer.content) return yield* refused(answer.content.failure);
        const secret = yield* Sealing.secret(keys, answer.sender);
        yield* read(then, answer, secret, (now) => ({ ...now, keys, wallet: answer.sender }));
        return { keys, secret };
      }),
    );

  /** Asks the person, in the popup. */
  const person = (request: Request): Effect.Effect<unknown, Failure> =>
    Effect.gen(function* () {
      // First, and before anything is waited for: the browser wants it in the click.
      const window = yield* windows.open(request.method);
      const then = left;
      const { accounts, chain } = yield* kept.read;
      if (accounts.length === 0 && !CONNECTS.has(request.method)) {
        const elsewhere = unauthorized("The wallet was disconnected in another tab");
        yield* window.end(elsewhere);
        return yield* Effect.fail(elsewhere);
      }
      const { keys, secret } = yield* agreed(then, window, accounts.length === 0);
      const action =
        request.method === "eth_requestAccounts"
          ? { method: "wallet_connect", params: [{ version: "1", capabilities: {} }] }
          : request;
      const encrypted = yield* Sealing.seal(secret, { action, chainId: chain });
      const answer = yield* window.ask(keys.public, { encrypted });
      const value = yield* read(then, answer, secret);
      return yield* settled(then, request, value);
    });

  /** What the page keeps of an answer, and the answer as the method has it. */
  const settled = (
    then: number,
    request: Request,
    value: unknown,
  ): Effect.Effect<unknown, Failure> => {
    const chain = chainAsked(request);
    if (chain !== undefined) {
      return Effect.as(
        keep(then, (session) => ({ ...session, chain })),
        value ?? null,
      );
    }
    if (!CONNECTS.has(request.method)) return Effect.succeed(value);
    return Option.match(accountsIn(value), {
      onNone: () => Effect.fail(internal("The wallet named no account that can be read")),
      onSome: (connected) => {
        const accounts: ReadonlyArray<Address.Address> = connected.accounts.map(
          ({ address }) => address,
        );
        return Effect.as(
          keep(then, (session) => ({ ...session, accounts })),
          request.method === "wallet_connect" ? value : writtenAccounts(accounts),
        );
      },
    });
  };

  /** Asks the node the wallet named for the chain. Its URL is a secret: no failure and no span has it. */
  const node = (session: Session, { method, params = [] }: Request) => {
    const url = nodeOf(session);
    if (url === undefined) {
      return Effect.fail(internal(`The wallet named no node for the chain ${session.chain}`));
    }
    return Transport.use((transport) => transport.request(method, params as Params)).pipe(
      Effect.provide(http(url)),
      Effect.provideContext(context),
      Effect.mapError((error): Failure =>
        error._tag === "RpcError"
          ? { code: error.code, message: error.message, data: error.data }
          : internal(error.message),
      ),
    );
  };

  /** What the page answers by itself, from what it knows of the wallet. */
  const here = (
    session: Session,
    request: Request,
  ): Effect.Effect<unknown, Failure> | undefined => {
    const accounts = writtenAccounts(session.accounts);
    switch (request.method) {
      case "eth_accounts":
        return Effect.succeed(accounts);
      case "eth_chainId":
        return Effect.succeed(hex(session.chain));
      case "net_version":
        return Effect.succeed(String(session.chain));
      case "wallet_disconnect":
        return Effect.as(disconnect, null);
      case "eth_requestAccounts":
        return accounts.length === 0 ? undefined : Effect.succeed(accounts);
      case "eth_coinbase":
        return accounts.length === 0 ? undefined : Effect.succeed(accounts[0]);
      case "wallet_getCapabilities":
        return accounts.length === 0 ? undefined : capabilities(session, request.params);
      case "wallet_switchEthereumChain": {
        const chain = chainAsked(request);
        const known =
          accounts.length === 0 ? options.chains : session.chains.map((each) => each.id);
        return chain === undefined || !known.includes(chain)
          ? undefined
          : Effect.as(
              kept.update((now) => ({ ...now, chain })),
              null,
            );
      }
    }
    return undefined;
  };

  /** Whether the popup is what a request needs. */
  const asks = (session: Session, { method }: Request) =>
    PERSON.has(method) && (session.accounts.length > 0 || CONNECTS.has(method));

  const answer = (request: Request): Effect.Effect<unknown, Failure> =>
    Effect.suspend(() => {
      const refusing = refusal(request);
      if (refusing !== undefined) return Effect.fail(refusing);
      const known = kept.now();
      // What this page knows says whether to open the popup: a store may take its time to answer.
      if (here(known, request) === undefined && asks(known, request)) return person(request);
      return Effect.flatMap(kept.read, (session) => {
        const answered = here(session, request);
        if (answered !== undefined) return answered;
        if (asks(session, request)) return person(request);
        return session.accounts.length === 0
          ? Effect.fail(
              unauthorized("No account is connected: ask for one with eth_requestAccounts"),
            )
          : node(session, request);
      });
    });

  /** The window closes, and the page forgets the wallet. */
  const disconnect = Effect.suspend(() => {
    left++;
    return Effect.andThen(windows.end(gone), forget);
  });

  return {
    disconnect,
    provider: {
      on: events.on,
      removeListener: events.removeListener,
      request: ({ method, params }) =>
        Effect.runPromiseWith(context)(
          Effect.result(answer(params === undefined ? { method } : { method, params })),
        ).then((result) =>
          Result.isSuccess(result) ? result.success : Promise.reject(thrown(result.failure)),
        ),
    },
  };
});
