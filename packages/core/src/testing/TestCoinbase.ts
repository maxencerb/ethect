/**
 * Coinbase Wallet as a test controls it: the other side of the protocol of
 * `CoinbaseWallet`, over a node. A page talks to it through `CoinbaseWallet.onPopup`, with real
 * keys and sealed messages, and neither a browser nor a network.
 */
import { Effect, Layer, Option, Predicate, Result, Schema, type Scope } from "effect";
import { Fetch } from "effect/http/FetchHttpClient";
import type * as Chain from "../chain/Chain.ts";
import { type Failure, sent, unauthorized } from "../coinbase/failures.ts";
import { Popup, Refused } from "../coinbase/Popup.ts";
import * as Protocol from "../coinbase/protocol.ts";
import * as Sealing from "../coinbase/sealing.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { textOf } from "./signIn.ts";
import * as TestWallet from "./TestWallet.ts";

/** What the wallet holds, and what its user answers. */
export interface Options {
  /** Accounts the node has unlocked. */
  readonly accounts: ReadonlyArray<Address.Address>;
  /**
   * The chains the wallet says it knows. The first URL of `rpc.http` is the node it names for each:
   * a chain with none has no node, and a read of the page fails on it.
   */
  readonly chains: readonly [Chain.Any, ...ReadonlyArray<Chain.Any>];
  /** What its user answers, now or as an effect. Default: yes to everything. */
  readonly approve?: NonNullable<TestWallet.Options["approve"]>;
  /** Requests the user looks at and does not answer until `wallet.unlock`: time to `close`. */
  readonly silent?: NonNullable<TestWallet.Options["silent"]>;
}

/** A Coinbase Wallet a test controls. */
export interface TestCoinbase {
  /** The popup, and a `fetch` that answers for the nodes the wallet names, and for no other. */
  readonly layer: Layer.Layer<Popup>;
  /** The wallet behind the popup: its requests, its accounts, its chain. */
  readonly wallet: TestWallet.TestWallet;
  /** How many popups were opened. */
  readonly opened: Effect.Effect<number>;
  /** From now on the browser blocks a popup, or lets it open again. */
  readonly block: (blocked: boolean) => Effect.Effect<void>;
  /**
   * The person closes the popup that is open. A payment that waits in it ends in `TxLost`, whether
   * they approved it or not: `wallet.unlock` is the one who had.
   */
  readonly close: Effect.Effect<void>;
  /** The wallet forgets the app: its next request is answered 4100. */
  readonly forget: Effect.Effect<void>;
}

const isIntroduction = Schema.is(
  Schema.Struct({
    requestId: Schema.String,
    data: Schema.Struct({ version: Schema.String, metadata: Schema.Unknown }),
  }),
);

const request = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    sender: Schema.String,
    content: Schema.Union([
      Schema.Struct({ handshake: Schema.Struct({ method: Schema.Literal("handshake") }) }),
      Schema.Struct({ encrypted: Protocol.sealed }),
    ]),
  }),
);

const Action = Schema.Struct({
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
});
const action = Schema.decodeUnknownEffect(
  Schema.Struct({ action: Action, chainId: Schema.Number }),
);
const call = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ ...Action.fields, id: Schema.Unknown })),
);

/** What a connection asks for beside it: to sign in, with ERC-7846. */
const signIn = Schema.decodeUnknownOption(
  Schema.Tuple([
    Schema.Struct({ capabilities: Schema.Struct({ signInWithEthereum: Schema.Unknown }) }),
  ]),
);

/** How long the popup hears another request once it has answered, as Coinbase documents it. */
const LINGERS = "200 millis";

/** A window the page opened, from the side of the wallet. */
interface Shown {
  readonly tell: (message: unknown) => void;
  closed: boolean;
  /** Whether the page said who it is. */
  introduced: boolean;
  /** How many requests are not answered yet. */
  waiting: number;
  /** How many it has answered. */
  answers: number;
  /** Until the page lets go of it. */
  readonly scope: Scope.Scope;
}

/**
 * The wallet's side of the protocol, over the node of the transport in context. Its popup hears
 * another request for 200 ms after an answer, then closes itself, as the real one is documented to.
 * The time is that of the program: under `TestClock`, the test adjusts it.
 *
 * Through `layer`, what the page reads at the URLs of `chains` is answered here, and no request
 * leaves the program. A page in a real browser asks those URLs itself: name a node it can reach.
 * That node does not know the batches of the wallet, so their status is read through `layer` alone.
 */
export const make = (
  options: Options,
): Effect.Effect<TestCoinbase, never, Transport.Transport | Scope.Scope> =>
  Effect.gen(function* () {
    const ids = options.chains.map((chain) => chain.id);
    const nodes = options.chains.flatMap(({ id, rpc }) =>
      rpc.http.slice(0, 1).map((url) => ({ id, url })),
    );
    const wallet = yield* TestWallet.make({ ...options, chains: ids });
    const keys = yield* Effect.orDie(Sealing.generate);
    /** The apps it knows, by the public key of their page. */
    const known = new Set<string>();
    let blocked = false;
    let opened = 0;
    let shown: Shown | undefined;
    let on = ids[0]!;

    /** The page switches with no popup: the wallet is where the page is each time it is asked. */
    const follow = (chainId: number) =>
      Effect.suspend(() => {
        const moves = chainId !== on && ids.includes(chainId);
        on = chainId;
        return moves ? wallet.setChain(chainId) : Effect.void;
      });

    const ask = (asked: typeof Action.Type): Effect.Effect<unknown, Failure> =>
      Effect.tryPromise({ try: () => wallet.provider.request(asked), catch: sent });

    /** The message of a sign-in, signed, when the page asks for one as it connects. */
    const signedIn = (address: Address.Address, params: unknown) =>
      Option.match(signIn(params), {
        onNone: () => Effect.succeed({}),
        onSome: ([{ capabilities }]) =>
          Effect.gen(function* () {
            const text = yield* textOf(capabilities.signInWithEthereum, address);
            const signature = yield* ask({
              method: "personal_sign",
              params: [Hex.fromUtf8(text), address],
            });
            return { signInWithEthereum: { message: text, signature } };
          }),
      });

    /** The person is asked, on the chain the page is on. */
    const answer = ({ action, chainId }: { action: typeof Action.Type; chainId: number }) =>
      Effect.gen(function* () {
        yield* follow(chainId);
        if (action.method !== "wallet_connect") return yield* ask(action);
        const accounts = (yield* ask({ method: "eth_requestAccounts" })) as ReadonlyArray<string>;
        const [first] = options.accounts;
        const signed = first === undefined ? {} : yield* signedIn(first, action.params);
        return {
          accounts: accounts.map((address, index) => ({
            address,
            capabilities: index === 0 ? signed : {},
          })),
        };
      });

    /** What the wallet says of itself beside each answer. */
    const data = {
      chains: Object.fromEntries(nodes.map(({ id, url }) => [id, url])),
      capabilities: Object.fromEntries(
        ids.map((id) => [`0x${id.toString(16)}`, { atomic: { status: "supported" } }]),
      ),
    };

    const content = ({ content, sender }: Option.Option.Value<ReturnType<typeof request>>) =>
      Effect.gen(function* () {
        if ("handshake" in content) known.add(sender);
        if (!known.has(sender)) {
          return { failure: unauthorized("The wallet does not know this app") };
        }
        const secret = yield* Sealing.secret(keys, sender);
        const value =
          "handshake" in content
            ? Effect.succeed(null)
            : Sealing.open(secret, content.encrypted).pipe(
                Effect.flatMap(action),
                Effect.orDie,
                Effect.flatMap(answer),
              );
        const result = yield* Effect.match(value, {
          onSuccess: (value) => ({ value }),
          onFailure: (error) => ({ error }),
        });
        return { encrypted: yield* Sealing.seal(secret, { result, data }) };
      }).pipe(Effect.orDie);

    const leave = (window: Shown) => {
      if (window.closed) return;
      window.tell({ event: "PopupUnload" });
      window.closed = true;
      if (shown === window) shown = undefined;
    };

    const receive = (window: Shown, message: unknown): Effect.Effect<void> => {
      if (isIntroduction(message)) return Effect.sync(() => void (window.introduced = true));
      const read = Option.getOrUndefined(request(message));
      // The popup answers nobody it was not told of.
      if (read === undefined || !window.introduced) return Effect.void;
      window.waiting++;
      return Effect.gen(function* () {
        const answer = yield* content(read);
        const id = crypto.randomUUID();
        window.tell({ id, requestId: read.id, sender: keys.public, content: answer });
        window.waiting--;
        const mine = ++window.answers;
        if ("handshake" in read.content) return;
        yield* Effect.sleep(LINGERS).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (window.waiting === 0 && window.answers === mine) leave(window);
            }),
          ),
          Effect.forkIn(window.scope),
        );
      });
    };

    const popup = Popup.of({
      available: true,
      open: (_url, tell) =>
        Effect.gen(function* () {
          if (blocked) {
            return yield* new Refused({ message: "The browser blocked the popup of the wallet" });
          }
          opened++;
          const window: Shown = {
            // Copied as `postMessage` copies, and there once the page is done with what it does.
            tell: (message) => {
              if (window.closed) return;
              const copy: unknown = structuredClone(message);
              queueMicrotask(() => tell(copy));
            },
            closed: false,
            introduced: false,
            waiting: 0,
            answers: 0,
            scope: yield* Effect.scope,
          };
          shown = window;
          yield* Effect.addFinalizer(() => Effect.sync(() => leave(window)));
          window.tell({ event: "PopupLoaded", id: crypto.randomUUID() });
          return {
            post: (message) =>
              Effect.suspend(() => {
                const copy: unknown = structuredClone(message);
                if (window.closed) return Effect.void;
                // what the person approves is done, whether the page is still there or not
                return Effect.asVoid(
                  Effect.forkDetach(receive(window, copy), { startImmediately: true }),
                );
              }),
            focus: Effect.void,
            closed: Effect.sync(() => window.closed),
          };
        }),
    });

    /** The nodes it named answer what the wallet answers. */
    const fromNode = (asked: string, body: unknown) =>
      Effect.gen(function* () {
        // Chains may share a node, and its URL does not say which one the page is on: the one it
        // was on when it last asked, if it is among them.
        const named = nodes.filter(({ url }) => url === asked).map(({ id }) => id);
        const chain = named.includes(on) ? on : named[0];
        if (chain === undefined || !Predicate.isString(body)) {
          return new Response(null, { status: 404 });
        }
        yield* follow(chain);
        const { id, ...sent } = yield* Effect.orDie(call(body));
        const answered = yield* Effect.result(
          sent.method === "eth_chainId" ? Effect.succeed(`0x${chain.toString(16)}`) : ask(sent),
        );
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            ...(Result.isSuccess(answered)
              ? { result: answered.success }
              : { error: answered.failure }),
          }),
        );
      });
    const context = yield* Effect.context<never>();
    const fetch: typeof globalThis.fetch = (input, init) =>
      Effect.runPromiseWith(context)(
        fromNode(input instanceof Request ? input.url : String(input), init?.body),
        init?.signal ? { signal: init.signal } : undefined,
      );

    return {
      layer: Layer.merge(Layer.succeed(Popup)(popup), Layer.succeed(Fetch)(fetch)),
      wallet,
      opened: Effect.sync(() => opened),
      block: (now) => Effect.sync(() => void (blocked = now)),
      close: Effect.sync(() => shown && leave(shown)),
      forget: Effect.sync(() => known.clear()),
    };
  });
