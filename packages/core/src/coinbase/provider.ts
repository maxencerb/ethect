/**
 * The wallet as an EIP-1193 provider: where each request is answered.
 *
 * ```text
 * here      eth_accounts, eth_chainId, net_version, eth_coinbase, wallet_getCapabilities,
 *           eth_requestAccounts while an account is connected, wallet_disconnect,
 *           wallet_switchEthereumChain to a chain the wallet named
 * popup     what the person decides: connecting, signing, sending, another chain
 * node      every other method: a POST to the node the wallet named for the chain.
 *           `wallet_getCallsStatus` goes to that of the chain the batch was sent on. A page that was
 *           loaded again does not know it: the nodes of the other chains are asked, one after the
 *           other, as long as the batch is unknown (5730)
 * 4200      eth_sign, eth_signTypedData_v2, eth_subscribe, eth_unsubscribe, a call without `to`,
 *           a transaction with a nonce, gas, fees or an access list: the wallet decides them
 * 4100      what needs an account, before one is connected
 *
 * each request in the popup says which chain it is for: the one a payment names, else the one the
 * page was last told, whatever another tab did since
 * in the popup, `eth_requestAccounts` is a handshake, then `wallet_connect`
 * the same connection asked twice at once is asked once: both get its answer
 * given up by the app, a connection or a signature of a message closes the popup. It stays for a
 * transaction that waits in it, whose hash is wanted
 * a window that is over while a payment waits in it is -32603, and says that it may be sent
 * whatever fails before the wallet is asked for a payment says that it was not sent
 * the layer closes while something is asked: 4900, but for a payment that was posted, as above
 * an answer with 4100, anywhere: the wallet does not know this page any more. The keys and the
 * account are dropped, and `accountsChanged` is []. So are keys that do not fit together
 * an answer is kept if the page did not give the request up, and if the store still has the keys
 * it was asked with: another tab may have disconnected, or connected again
 * ```
 */
import { Deferred, Effect, Equal, Option, Predicate, Schema, type Scope, Semaphore } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { Emitter } from "../internal/emitter.ts";
import { passedOn } from "../internal/rejection.ts";
import { codes } from "../internal/rpcCodes.ts";
import type * as Address from "../primitives/Address.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Wallet from "../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { over } from "../transport/http.ts";
import type { Params } from "../transport/jsonRpc.ts";
import * as Made from "../transport/made.ts";
import { Transport } from "../transport/service.ts";
import {
  type Failure,
  internal,
  Left,
  Refused,
  rejected,
  sent,
  unauthorized,
  unsent,
  unsupported,
} from "./failures.ts";
import { make as keeping, nodeOf, none, type Session } from "./kept.ts";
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

/** What the wallet sends once the person approves, whether the page still hears it or not. */
const PAYS = new Set(["eth_sendTransaction", "wallet_sendCalls"]);

/** What is worth nothing once nobody waits for it. A transaction is not in it: it may be sent. */
const PASSING = new Set([
  ...CONNECTS,
  "personal_sign",
  "eth_signTypedData",
  "eth_signTypedData_v1",
  "eth_signTypedData_v3",
  "eth_signTypedData_v4",
  "wallet_sign",
]);

/** What this wallet does not have. */
const ABSENT = new Set(["eth_sign", "eth_signTypedData_v2", "eth_subscribe", "eth_unsubscribe"]);

const gone = rejected("The app gave the request up before the wallet answered");
const elsewhere = unauthorized("Another tab disconnected the wallet, or connected it again");
const released: Failure = { code: codes.Disconnected, message: "The app let go of the wallet" };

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

/** The chain a payment names, when it names one. */
const chainNamed = ({ method, params }: Request): number | undefined => {
  const asked = first(params);
  return PAYS.has(method) && Predicate.hasProperty(asked, "chainId")
    ? Option.getOrUndefined(idOf(asked.chainId))
    : undefined;
};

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

/** What a change of the session is to who listens to the provider. */
const told =
  (emit: Emitter["emit"]) =>
  (before: Session, after: Session): void => {
    if (before.accounts.join() !== after.accounts.join()) {
      emit("accountsChanged", writtenAccounts(after.accounts));
      if (after.accounts.length === 0) return;
    }
    if (before.chain !== after.chain) emit("chainChanged", hex(after.chain));
  };

/** The page and the store as they were when something was asked. */
interface Asked {
  /** How many times the app had given up what it asked. */
  readonly given: number;
  /** The public key of the page, `undefined` before it has one. */
  readonly keys: string | undefined;
}

/** A connection the person is asked for. */
interface Connecting {
  readonly request: Request;
  readonly answer: Deferred.Deferred<unknown, Failure>;
}

const isSame = (one: Request, other: Request) =>
  one.method === other.method &&
  (one.method === "eth_requestAccounts" || Equal.equals(one.params, other.params));

export const make = Effect.fnUntraced(function* (options: {
  readonly chains: ReadonlyArray<number>;
  readonly first: number;
  /** Where the session is in the store. */
  readonly key: string;
  readonly windows: Windows;
}): Effect.fn.Return<
  {
    readonly provider: Eip1193.Provider;
    readonly disconnect: Effect.Effect<void>;
    readonly cancel: Effect.Effect<void>;
  },
  never,
  HttpClient.HttpClient | KeyValueStore | Scope.Scope
> {
  const { windows } = options;
  const { emit, provider } = yield* Made.make((method, params) => answer({ method, params }));
  /** Fails once the app lets go of the wallet. */
  const letGo = Deferred.makeUnsafe<never, Failure>();
  // This runs before the provider closes, which cuts a request off and cannot say whether it was
  // sent. The window is told first: it knows which payment was posted.
  yield* Effect.addFinalizer(() =>
    Effect.andThen(windows.end(released), Effect.asVoid(Deferred.fail(letGo, released))),
  );
  const kept = yield* keeping(options.key, none(options.first), told(emit));
  const context = yield* Effect.context<HttpClient.HttpClient>();
  const oneHandshake = Semaphore.makeUnsafe(1).withPermits(1);

  const connecting = new Set<Connecting>();

  /** The chain of each batch this page asked for, by its id. */
  const batches = new Map<unknown, number>();

  /** What the person is asked now. */
  const asking = new Set<{ readonly passing: boolean }>();

  /** How many times the app gave up what it asked: an answer from before changes nothing. */
  let given = 0;

  const forgotten = () => none(options.first);

  /** Changes the session, unless it is no longer the one of what was asked. Says whether it did. */
  const keep = (asked: Asked, change: (session: Session) => Session) =>
    kept.update((session) =>
      asked.given === given && asked.keys === session.keys?.public ? change(session) : undefined,
    );

  /** The same, for an answer that is nothing if it is not kept. */
  const settle = (asked: Asked, change: (session: Session) => Session) =>
    Effect.flatMap(keep(asked, change), (did) => {
      if (did) return Effect.void;
      return Effect.fail(asked.given === given ? elsewhere : gone);
    });

  /** Fails with what the wallet refused. A page it does not know any more is told so. */
  const refused = (asked: Asked, error: unknown): Effect.Effect<never, Refused> => {
    const failure = sent(error);
    return Effect.andThen(
      failure.code === codes.Unauthorized ? keep(asked, forgotten) : Effect.void,
      Effect.fail(new Refused({ failure })),
    );
  };

  /** Opens an answer: what the wallet says, and what the page learns beside it. */
  const read = Effect.fnUntraced(function* (
    asked: Asked,
    { content }: Protocol.Answer,
    secret: CryptoKey,
  ): Effect.fn.Return<
    {
      readonly said: Effect.Effect<unknown, Refused>;
      readonly learn: (session: Session) => Session;
    },
    Failure | Refused
  > {
    if ("failure" in content) return yield* refused(asked, content.failure);
    const opened = Option.getOrUndefined(
      Protocol.opened(yield* Sealing.open(secret, content.encrypted)),
    );
    if (opened === undefined) {
      return yield* Effect.fail(internal("The wallet answered what is not of its protocol"));
    }
    const { data, result } = opened;
    return {
      said: "error" in result ? refused(asked, result.error) : Effect.succeed(result.value),
      learn: (session) => {
        const { chains, ...rest } = Protocol.told(data);
        // a chain it does not tell again, or not so that it can be read, keeps its node
        const others = session.chains.filter(({ id }) => !chains.some((each) => each.id === id));
        return { ...session, ...rest, chains: [...chains, ...others] };
      },
    };
  });

  /**
   * The keys of the page, and the secret it shares with the wallet: asked of it when there is none.
   */
  const agreed = (then: number, window: Conversation, connects: boolean) =>
    oneHandshake(
      Effect.gen(function* () {
        const session = kept.now();
        const asked: Asked = { given: then, keys: session.keys?.public };
        // Keys that do not fit never will: without them, the next connection makes new ones.
        const secretOf = (keys: Sealing.Keys, wallet: string) =>
          Effect.tapError(Sealing.secret(keys, wallet), () => keep(asked, forgotten));
        if (session.keys !== undefined && session.wallet !== undefined && !connects) {
          return { keys: session.keys, secret: yield* secretOf(session.keys, session.wallet) };
        }
        const keys = session.keys ?? (yield* Sealing.generate);
        const answer = yield* window.ask(keys.public, Protocol.handshake);
        if ("failure" in answer.content) return yield* refused(asked, answer.content.failure);
        const secret = yield* secretOf(keys, answer.sender);
        const { learn, said } = yield* read(asked, answer, secret);
        yield* settle(asked, (now) => ({ ...learn(now), keys, wallet: answer.sender }));
        yield* said;
        return { keys, secret };
      }),
    );

  /** Asks the person, in the popup. */
  const person = (request: Request): Effect.Effect<unknown, Failure> => {
    const pays = PAYS.has(request.method);
    // As the page was last told it. Another tab may switch before this is sealed.
    const chainId = chainNamed(request) ?? kept.now().chain;
    let asked = false;
    // First, and before anything is waited for: the browser wants the window in the click.
    const answered = windows.use(request.method, (window) =>
      Effect.gen(function* () {
        const then = given;
        const { accounts } = yield* kept.read;
        if (accounts.length === 0 && !CONNECTS.has(request.method)) {
          return yield* Effect.fail(elsewhere);
        }
        const { keys, secret } = yield* agreed(then, window, accounts.length === 0);
        const before: Asked = { given: then, keys: keys.public };
        const action =
          request.method === "eth_requestAccounts"
            ? { method: "wallet_connect", params: [{ version: "1", capabilities: {} }] }
            : request;
        const encrypted = yield* Sealing.seal(secret, { action, chainId });
        asked = true;
        const batch = request.method === "wallet_sendCalls" ? first(request.params) : undefined;
        // before its answer, which may never come
        if (Predicate.hasProperty(batch, "id")) batches.set(batch.id, chainId);
        const answer = yield* Effect.tapError(
          window.ask(keys.public, { encrypted }, pays),
          // not posted: the popup it is asked in next may never open
          (error) => Effect.sync(() => void (asked = !(error instanceof Left))),
        );
        const { learn, said } = yield* read(before, answer, secret);
        // Kept or not, the answer is the wallet's: a transaction it sent is sent.
        yield* keep(before, learn);
        const value = yield* said;
        if (batch !== undefined && Predicate.hasProperty(value, "id")) {
          batches.set(value.id, chainId);
        }
        return yield* settled(before, request, value);
      }),
    );
    return Effect.mapError(Effect.raceFirst(answered, Deferred.await(letGo)), (failure) =>
      pays && !asked ? unsent(failure) : failure,
    );
  };

  /** The same, known for as long as the person is asked. */
  const ask = (request: Request): Effect.Effect<unknown, Failure> =>
    Effect.suspend(() => {
      const mine = { passing: PASSING.has(request.method) };
      asking.add(mine);
      return Effect.ensuring(
        person(request),
        Effect.sync(() => asking.delete(mine)),
      );
    });

  /** The same connection asked twice, by a double click, is asked once. */
  const connect = (request: Request): Effect.Effect<unknown, Failure> =>
    Effect.suspend(() => {
      const same = Array.from(connecting).find((each) => isSame(each.request, request));
      if (same !== undefined) return Effect.andThen(windows.show, Deferred.await(same.answer));
      const mine: Connecting = { request, answer: Deferred.makeUnsafe() };
      connecting.add(mine);
      return Effect.onExit(ask(request), (exit) =>
        Effect.sync(() => {
          connecting.delete(mine);
          Deferred.doneUnsafe(mine.answer, exit);
        }),
      );
    });

  /** What the page keeps of an answer, and the answer as the method has it. */
  const settled = (
    asked: Asked,
    request: Request,
    value: unknown,
  ): Effect.Effect<unknown, Failure> => {
    const chain = chainAsked(request);
    if (chain !== undefined) {
      return Effect.as(
        settle(asked, (session) => ({ ...session, chain })),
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
          settle(asked, (session) => ({ ...session, accounts })),
          request.method === "wallet_connect" ? value : writtenAccounts(accounts),
        );
      },
    });
  };

  /**
   * Asks the node the wallet named for a chain. Its URL is a secret: no failure and no span has
   * it.
   */
  const node = (
    session: Session,
    chain: number,
    { method, params = [] }: Request,
  ): Effect.Effect<unknown, Failure> => {
    const url = nodeOf(session, chain);
    if (url === undefined) {
      return Effect.fail(internal(`The wallet named no node for the chain ${chain}`));
    }
    return Transport.use((transport) => transport.request(method, params as Params)).pipe(
      Effect.provide(over(url, {}, undefined)),
      Effect.provideContext(context),
      Effect.mapError(passedOn),
    );
  };

  /**
   * Where a batch stands: the page may be on another chain by now, and an id does not say its own.
   */
  const status = (session: Session, request: Request): Effect.Effect<unknown, Failure> => {
    const sentOn = batches.get(first(request.params));
    if (sentOn !== undefined) return node(session, sentOn, request);
    const others = session.chains.flatMap(({ id }) => (id === session.chain ? [] : [id]));
    return others.reduce(
      (known, chain) =>
        Effect.catch(known, (failure) =>
          failure.code === codes.UnknownBundleId
            ? node(session, chain, request)
            : Effect.fail(failure),
        ),
      node(session, session.chain, request),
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
      const asked = CONNECTS.has(request.method) ? connect : ask;
      const refusing = refusal(request);
      if (refusing !== undefined) return Effect.fail(refusing);
      const known = kept.now();
      // What this page knows says whether to open the popup: a store may take its time to answer.
      if (here(known, request) === undefined && asks(known, request)) return asked(request);
      return Effect.flatMap(kept.read, (session) => {
        const answered = here(session, request);
        if (answered !== undefined) return answered;
        if (asks(session, request)) return asked(request);
        return session.accounts.length === 0
          ? Effect.fail(
              unauthorized("No account is connected: ask for one with eth_requestAccounts"),
            )
          : request.method === "wallet_getCallsStatus"
            ? status(session, request)
            : node(session, session.chain, request);
      });
    });

  /** What is on its way connects nothing any more. */
  const dropped = Effect.sync(() => {
    given++;
    connecting.clear();
  });

  /** Whatever the person is asked, they need not answer any more. */
  const give = Effect.andThen(dropped, windows.end(gone));

  /** The window closes, and the page forgets the wallet. */
  const disconnect = Effect.andThen(give, kept.update(forgotten));

  return {
    disconnect,
    // The person is asked in one window. One that holds a transaction stays for it.
    cancel: Effect.suspend(() => {
      const passing = Array.from(asking, (each) => each.passing);
      if (!passing.includes(true)) return Effect.void;
      return passing.includes(false) ? dropped : give;
    }),
    provider: { ...provider, namesChain: true },
  };
});
