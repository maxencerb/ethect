/**
 * Coinbase Wallet as a test controls it: the other side of the protocol of
 * `CoinbaseWallet`, over a node. A page talks to it through `CoinbaseWallet.onPopup`, with real
 * keys and sealed messages, and neither a browser nor a network.
 */
import { Effect, Layer, Option, Result, Schema, type Scope } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import type * as Chain from "../chain/Chain.ts";
import { type Failure, sent, unauthorized } from "../coinbase/failures.ts";
import { Popup, PopupRefused } from "../coinbase/Popup.ts";
import * as Protocol from "../coinbase/protocol.ts";
import * as Sealing from "../coinbase/sealing.ts";
import { codes } from "../internal/rpcCodes.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Siwe from "../siwe/message.ts";
import type * as Transport from "../transport/service.ts";
import * as TestWallet from "./TestWallet.ts";

/** What the wallet holds, and what its user answers. */
export interface Options {
  /** Accounts the node has unlocked. */
  readonly accounts: ReadonlyArray<Address.Address>;
  /** The chains the wallet says it knows, with a node for each. */
  readonly chains: readonly [Chain.Any, ...ReadonlyArray<Chain.Any>];
  /** What its user answers. Default: yes to everything. */
  readonly approve?: NonNullable<TestWallet.Options["approve"]>;
  /** Requests the user looks at and does not answer until `wallet.unlock`: time to `close`. */
  readonly silent?: NonNullable<TestWallet.Options["silent"]>;
}

/** A Coinbase Wallet a test controls. */
export interface TestCoinbase {
  /** The popup, and the nodes the wallet names. */
  readonly layer: Layer.Layer<Popup | HttpClient.HttpClient>;
  /** The wallet behind the popup: its requests, its accounts, its chain. */
  readonly wallet: TestWallet.TestWallet;
  /** How many popups were opened. */
  readonly opened: Effect.Effect<number>;
  /** From now on the browser blocks a popup, or lets it open again. */
  readonly block: (blocked: boolean) => Effect.Effect<void>;
  /** The person closes the popup that is open. */
  readonly close: Effect.Effect<void>;
  /** The wallet forgets the app: its next request is answered 4100. */
  readonly forget: Effect.Effect<void>;
}

/** Where the nodes the wallet names are, one path for each chain. */
const NODES = "https://nodes.example.com/";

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
    Schema.Struct({
      capabilities: Schema.Struct({
        signInWithEthereum: Schema.Struct({
          nonce: Schema.String,
          chainId: Quantity.numberSchema,
          domain: Schema.optionalKey(Schema.String),
          uri: Schema.optionalKey(Schema.String),
          scheme: Schema.optionalKey(Schema.String),
          statement: Schema.optionalKey(Schema.String),
          requestId: Schema.optionalKey(Schema.String),
          resources: Schema.optionalKey(Schema.Array(Schema.String)),
          issuedAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
          expirationTime: Schema.optionalKey(Schema.DateTimeUtcFromString),
          notBefore: Schema.optionalKey(Schema.DateTimeUtcFromString),
        }),
      }),
    }),
  ]),
);

/** A window the page opened, from the side of the wallet. */
interface Shown {
  readonly tell: (message: unknown) => void;
  closed: boolean;
  /** Whether the page said who it is. */
  introduced: boolean;
  /** How many requests are not answered yet. */
  waiting: number;
}

/**
 * The wallet's side of the protocol, over the node of the transport in context. Its popup closes
 * itself once the person has answered, as the real one does a moment later.
 */
export const make = (
  options: Options,
): Effect.Effect<TestCoinbase, never, Transport.Transport | Scope.Scope> =>
  Effect.gen(function* () {
    const ids = options.chains.map((chain) => chain.id);
    const wallet = yield* TestWallet.make({ ...options, chains: ids });
    const keys = yield* Effect.orDie(Sealing.generate);
    /** The apps it knows, by the public key of their page. */
    const known = new Set<string>();
    let blocked = false;
    let opened = 0;
    let shown: Shown | undefined;
    let on = ids[0]!;

    const ask = (asked: typeof Action.Type): Effect.Effect<unknown, Failure> =>
      Effect.tryPromise({ try: () => wallet.provider.request(asked), catch: sent });

    /** The message of a sign-in, signed, when the page asks for one as it connects. */
    const signedIn = (address: Address.Address, params: unknown) =>
      Option.match(signIn(params), {
        onNone: () => Effect.succeed({}),
        onSome: ([{ capabilities }]) =>
          Effect.gen(function* () {
            // what the page leaves out is what the browser says of it
            const { host, origin } = globalThis.location ?? new URL("https://localhost");
            const fields = { domain: host, uri: origin, ...capabilities.signInWithEthereum };
            const { text } = yield* Effect.mapError(
              Siwe.make({ ...fields, address }),
              ({ message }): Failure => ({ code: codes.InvalidParams, message }),
            );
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
        if (chainId !== on && ids.includes(chainId)) yield* wallet.setChain(chainId);
        on = chainId;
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
      chains: Object.fromEntries(ids.map((id) => [id, `${NODES}${id}`])),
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
      return Effect.map(content(read), (content) => {
        const id = crypto.randomUUID();
        window.tell({ id, requestId: read.id, sender: keys.public, content });
        window.waiting--;
        if (!("handshake" in read.content) && window.waiting === 0) leave(window);
      });
    };

    const popup = Popup.of({
      available: true,
      open: (_url, tell) =>
        Effect.gen(function* () {
          if (blocked) return yield* new PopupRefused({ message: "The test blocks popups" });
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
          };
          shown = window;
          yield* Effect.addFinalizer(() => Effect.sync(() => leave(window)));
          window.tell({ event: "PopupLoaded", id: crypto.randomUUID() });
          return {
            post: (message) =>
              Effect.sync(() => {
                const copy: unknown = structuredClone(message);
                if (!window.closed) Effect.runFork(receive(window, copy));
              }),
            focus: Effect.void,
            closed: Effect.sync(() => window.closed),
          };
        }),
    });

    /** The nodes it named answer what the wallet answers. */
    const nodes = HttpClient.make((asked) =>
      Effect.gen(function* () {
        const response = (body: string | null, status = 200) =>
          HttpClientResponse.fromWeb(asked, new Response(body, { status }));
        if (!asked.url.startsWith(NODES) || asked.body._tag !== "Uint8Array") {
          return response(null, 404);
        }
        const { id, ...sent } = yield* Effect.orDie(
          call(new TextDecoder().decode(asked.body.body)),
        );
        const chain = Number(asked.url.slice(NODES.length));
        const answered = yield* Effect.result(
          sent.method === "eth_chainId" ? Effect.succeed(`0x${chain.toString(16)}`) : ask(sent),
        );
        return response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            ...(Result.isSuccess(answered)
              ? { result: answered.success }
              : { error: answered.failure }),
          }),
        );
      }),
    );

    return {
      layer: Layer.merge(Layer.succeed(Popup)(popup), Layer.succeed(HttpClient.HttpClient)(nodes)),
      wallet,
      opened: Effect.sync(() => opened),
      block: (now) => Effect.sync(() => void (blocked = now)),
      close: Effect.sync(() => shown && leave(shown)),
      forget: Effect.sync(() => known.clear()),
    };
  });
