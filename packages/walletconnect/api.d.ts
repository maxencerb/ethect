// What @ethect/walletconnect exports. Written by `vp run api`.

// @ethect/walletconnect/apps
export * from "./apps/popular.mjs";
export * from "./apps/metaMask.mjs";
export * from "./apps/rabby.mjs";
export * from "./apps/zerion.mjs";
export * from "./apps/rainbow.mjs";
export * from "./apps/trust.mjs";
export * from "./apps/okx.mjs";
export * from "./apps/binance.mjs";
export * from "./apps/bitget.mjs";
export * from "./apps/uniswap.mjs";
export * from "./apps/ledger.mjs";
export * from "./apps/imToken.mjs";

// @ethect/walletconnect/WalletConnect
export interface Approved {
  readonly accounts: ReadonlyArray<Account>;
  readonly methods: ReadonlyArray<string>;
  readonly events: ReadonlyArray<string>;
  readonly expiresAt: DateTime.Utc;
}
export interface ConnectOptions {
  readonly app?: App;
  readonly chains?: readonly [Chain.Chain, ...ReadonlyArray<Chain.Chain>];
  readonly methods?: ReadonlyArray<string>;
  readonly timeout?: Duration.Input;
  readonly sessionProperties?: Readonly<Record<string, string>>;
  readonly scopedProperties?: Readonly<Record<string, unknown>>;
}
export interface Options extends Omit<ConnectOptions, "app"> {
  readonly metadata: Metadata;
  readonly chains: readonly [Chain.Chain, ...ReadonlyArray<Chain.Chain>];
}
export interface Pairing {
  readonly uri: string;
  readonly approval: Effect.Effect<Session, Signer.Rejected | WalletConnectError | RelayError>;
}
export interface Code {
  readonly uri: string;
  readonly cancel: Effect.Effect<void>;
  readonly app?: App;
}
export interface Session extends Eip1193.Provider {
  readonly topic: string;
  readonly peer: Metadata;
  readonly app?: App;
  readonly get: Effect.Effect<Approved>;
  readonly signer: Layer.Layer<Signer.Signer | Signer.Sender>;
  readonly disconnect: Effect.Effect<void>;
}
export declare const connect: (options?: ConnectOptions) => Effect.Effect<Pairing, WalletConnectError | RelayError, WalletConnect>;
export declare const sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError, WalletConnect>;
export declare const changes: Stream.Stream<ReadonlyArray<Session>, never, WalletConnect>;
export declare const code: Stream.Stream<Option.Option<Code>, never, WalletConnect>;
export declare const onRelay: {
  (options: Omit<Options, "chains"> & {
    readonly chains?: undefined;
  }): Layer.Layer<WalletConnect, never, KeyValueStore | Relay | Chains>;
  (options: Options): Layer.Layer<WalletConnect, never, KeyValueStore | Relay>;
};
export declare const layer: {
  (options: Omit<Options, "chains"> & {
    readonly chains?: undefined;
    readonly projectId: string;
  }): Layer.Layer<WalletConnect | Relay | Project, never, KeyValueStore | WebSocketConstructor | Chains>;
  (options: Options & {
    readonly projectId: string;
  }): Layer.Layer<WalletConnect | Relay | Project, never, KeyValueStore | WebSocketConstructor>;
};
export { type Account, type App, WalletConnectError as Error, type Metadata, Project, WalletConnect, apps, directory, id, link, reasonOf, wallets };

// @ethect/walletconnect
export * as WalletConnect from "./client/WalletConnect.mjs";

// @ethect/walletconnect/relay
export * as Relay from "./relay/Relay.mjs";

// @ethect/walletconnect/relay/Relay
export interface Outgoing {
  readonly topic: string;
  readonly message: string;
  readonly tag: number;
  readonly ttl: number;
  readonly until?: number;
  readonly prompt?: boolean;
}
export interface Incoming {
  readonly topic: string;
  readonly message: string;
  readonly tag: number;
  readonly publishedAt: number;
}
export type State = {
  readonly _tag: "Idle";
} | {
  readonly _tag: "Connecting";
} | {
  readonly _tag: "Connected";
} | {
  readonly _tag: "Away";
  readonly since: DateTime.Utc;
  readonly error: RelayError;
};
export declare const changes: Stream.Stream<State, never, Relay>;
export interface Options {
  readonly projectId?: string;
  readonly requestTimeout?: Duration.Input;
}
export declare const webSocket: (url: string | URL | Redacted.Redacted<string>, options?: Options) => Layer.Layer<Relay, never, KeyValueStore | WebSocketConstructor>;
export declare const reown: (options: {
  readonly projectId: string;
}) => Layer.Layer<Relay, never, KeyValueStore | WebSocketConstructor>;
export declare const memory: Layer.Layer<Relay>;
export declare const acrossTabs: <E, R>(relay: Layer.Layer<Relay, E, R>) => Layer.Layer<Relay, E, R>;
export { RelayError as Error, Relay };

// @ethect/walletconnect/server
export * as RelayServer from "./server/RelayServer.mjs";

// @ethect/walletconnect/server/RelayServer
export interface Client {
  readonly id: string;
  readonly projectId: string | undefined;
  readonly origin: string | undefined;
}
export interface Options {
  readonly path?: `/${string}`;
  readonly url?: `ws://${string}` | `wss://${string}`;
  readonly allow?: (client: Client) => Effect.Effect<boolean, never, HttpServerRequest.HttpServerRequest>;
  readonly limits?: Limits;
}
export declare const layer: ({ allow, limits: given, path, url }?: Options) => Layer.Layer<never, never, HttpRouter.HttpRouter>;
export type { Limits };

// @ethect/walletconnect/wallet
export * as Wallet from "./wallet/Wallet.mjs";

// @ethect/walletconnect/wallet/Wallet
export interface Offer {
  readonly chains: ReadonlyArray<Chain.Chain>;
  readonly accounts: ReadonlyArray<Address.Address>;
  readonly methods?: ReadonlyArray<string>;
  readonly sessionProperties?: Readonly<Record<string, unknown>>;
  readonly scopedProperties?: Readonly<Record<string, unknown>>;
}
export interface Proposal {
  readonly app: Metadata;
  readonly required: {
    readonly chainIds: ReadonlyArray<number>;
    readonly methods: ReadonlyArray<string>;
  };
  readonly optional: {
    readonly chainIds: ReadonlyArray<number>;
    readonly methods: ReadonlyArray<string>;
  };
  readonly expiresAt: DateTime.Utc;
  readonly preview: (offer: Offer) => Effect.Effect<Approved, WalletConnectError>;
  readonly approve: (offer: Offer) => Effect.Effect<Session, WalletConnectError | RelayError>;
  readonly reject: Effect.Effect<void>;
  readonly over: Effect.Effect<void>;
}
export interface Session {
  readonly topic: string;
  readonly app: Metadata;
  readonly get: Effect.Effect<Approved>;
  readonly update: (offer: Pick<Offer, "chains" | "accounts">) => Effect.Effect<void, WalletConnectError | RelayError>;
  readonly extend: Effect.Effect<void, WalletConnectError | RelayError>;
  readonly emit: (event: {
    readonly name: string;
    readonly data: unknown;
    readonly chainId: number;
  }) => Effect.Effect<void, WalletConnectError | RelayError>;
  readonly disconnect: Effect.Effect<void>;
}
export interface Ended {
  readonly _tag: "App" | "Wallet" | "Expired";
  readonly session: Session;
}
export type Ask =
{
  readonly _tag: "Message";
  readonly from: Address.Address;
  readonly message: Hex.Hex;
  readonly text?: string;
} |
{
  readonly _tag: "TypedData";
  readonly from: Address.Address;
  readonly data: Signer.TypedData;
} |
{
  readonly _tag: "Transaction";
  readonly from: Address.Address;
  readonly call: Call.Encoded;
  readonly fields: Tx.Fields;
  readonly sends: boolean;
} |
{
  readonly _tag: "Calls";
  readonly from: Address.Address;
  readonly calls: ReadonlyArray<Call.Encoded>;
  readonly atomicRequired: boolean;
  readonly capabilities: WalletCapabilities.Request;
  readonly id?: string;
} |
{
  readonly _tag: "Read";
} |
{
  readonly _tag: "Other";
};
export interface Request {
  readonly session: Session;
  readonly chainId: number;
  readonly method: string;
  readonly params: unknown;
  readonly ask: Ask;
  readonly expiresAt: DateTime.Utc;
  readonly answerWith: <R>(work: Effect.Effect<object | string | number | boolean | null, Refusal, R>) => Effect.Effect<boolean, never, R>;
  readonly reject: Effect.Effect<void>;
  readonly over: Effect.Effect<void>;
}
export interface Batch {
  readonly id: string;
  readonly chainId: number;
  readonly pending?: Tx.Pending;
  readonly atomic: boolean;
  readonly whole: boolean;
}
export declare const pair: (uri: string) => Effect.Effect<void, WalletConnectError | RelayError, Wallet>;
export declare const proposals: Stream.Stream<Proposal, never, Wallet>;
export declare const requests: Stream.Stream<Request, never, Wallet>;
export declare const sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError, Wallet>;
export declare const changes: Stream.Stream<ReadonlyArray<Session>, never, Wallet>;
export declare const ended: Stream.Stream<Ended, never, Wallet>;
export declare const onRelay: (options: {
  readonly metadata: Metadata;
}) => Layer.Layer<Wallet, never, KeyValueStore | Relay>;
export declare const layer: (options: {
  readonly projectId: string;
  readonly metadata: Metadata;
}) => Layer.Layer<Wallet | Relay, never, KeyValueStore | WebSocketConstructor>;
export { type Account, type Approved, WalletConnectError as Error, type Metadata, Refusal, Wallet, answer, estimate, handle, methods, run, unattended, visible };

// named above: apps/binance
export declare const binance: App;

// named above: apps/bitget
export declare const bitget: App;

// named above: apps/imToken
export declare const imToken: App;

// named above: apps/ledger
export declare const ledger: App;

// named above: apps/metaMask
export declare const metaMask: App;

// named above: apps/okx
export declare const okx: App;

// named above: apps/popular
export declare const popular: ReadonlyArray<App>;

// named above: apps/rabby
export declare const rabby: App;

// named above: apps/rainbow
export declare const rainbow: App;

// named above: apps/trust
export declare const trust: App;

// named above: apps/uniswap
export declare const uniswap: App;

// named above: apps/zerion
export declare const zerion: App;

// named above: client/app
export type App = {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly link: string;
  readonly get?: Wallets.Get;
};
export declare const App: Schema.Codec<App>;

// named above: client/directory
export declare const directory: () => Layer.Layer<Wallets.Wallets, never, WalletConnect | Project | HttpClient.HttpClient>;

// named above: client/link
export declare const link: (wallet: string, uri: string) => string;

// named above: client/provider
export declare const reasonOf: ({ cause }: Signer.Error) => Option.Option<WalletConnectError["reason"] | RelayError["reason"]>;

// named above: client/service
declare const WalletConnect_base: Context.ServiceClass<WalletConnect, "@ethect/walletconnect/WalletConnect", {
  readonly chains: ReadonlyArray<Chain.Chain>;
  readonly connect: (options?: ConnectOptions) => Effect.Effect<Pairing, WalletConnectError | RelayError>;
  readonly sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError>;
  readonly changes: Stream.Stream<ReadonlyArray<Session>>;
  readonly code: Stream.Stream<Option.Option<Code>>;
  readonly codes: Stream.Stream<ReadonlyArray<Code>>;
  readonly picked: Effect.Effect<ReadonlyArray<App>, WalletConnectError>;
}>;
export declare class WalletConnect extends WalletConnect_base {}
declare const Project_base: Context.ServiceClass<Project, "@ethect/walletconnect/Project", {
  readonly id: Redacted.Redacted<string>;
}>;
export declare class Project extends Project_base {}
export type { Approved, Code, ConnectOptions, Options, Pairing, Session };

// named above: client/wallets
export declare const id = "walletConnect";
export declare const wallets: Layer.Layer<Wallets.Wallets, never, WalletConnect>;
export declare const apps: (apps: ReadonlyArray<App>) => Layer.Layer<Wallets.Wallets, never, WalletConnect>;

// named above: protocol/errors
declare const WalletConnectError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "WalletConnectError";
} & Readonly<A>;
export declare class WalletConnectError extends WalletConnectError_base<{
  readonly reason: {
    readonly _tag: "NoAnswer";
  } | {
    readonly _tag: "Unsupported";
  } | {
    readonly _tag: "InvalidUri";
  } | {
    readonly _tag: "InvalidOption";
  } | {
    readonly _tag: "Ended";
  } | {
    readonly _tag: "Closed";
  } | {
    readonly _tag: "Storage";
  };
  readonly message: string;
  readonly cause?: unknown;
}> {}

// named above: protocol/messages
declare const Refusal_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "Refusal";
} & Readonly<A>;
export declare class Refusal extends Refusal_base<{
  readonly code?: number;
  readonly message: string;
  readonly data?: unknown;
}> {}

// named above: protocol/metadata
export type Metadata = {
  readonly name: string;
  readonly description: string;
  readonly url: string;
  readonly icons: ReadonlyArray<string>;
  readonly redirect?: {
    readonly native?: string;
    readonly universal?: string;
  };
};
export declare const Metadata: Schema.Codec<Metadata>;

// named above: protocol/namespaces
export interface Account {
  readonly address: Address.Address;
  readonly chainId: number;
}

// named above: protocol/visible
export declare const visible: (text: string) => string;

// named above: relay/errors
declare const RelayError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RelayError";
} & Readonly<A>;
export declare class RelayError extends RelayError_base<{
  readonly reason: {
    readonly _tag: "Unreachable";
  } | {
    readonly _tag: "Unconfirmed";
  } | {
    readonly _tag: "ProjectId";
  } | {
    readonly _tag: "Refused";
  } | {
    readonly _tag: "TooLong";
  } | {
    readonly _tag: "InvalidOption";
  } | {
    readonly _tag: "Closed";
  } | {
    readonly _tag: "Storage";
  };
  readonly message: string;
  readonly cause?: unknown;
}> {}

// named above: relay/service
declare const Relay_base: Context.ServiceClass<Relay, "@ethect/walletconnect/Relay", {
  readonly id: Effect.Effect<string, RelayError>;
  readonly publish: (message: Outgoing) => Effect.Effect<void, RelayError>;
  readonly subscribe: (topic: string, receive: (message: Incoming) => Effect.Effect<void>) => Effect.Effect<void, RelayError, Scope.Scope>;
  readonly refresh: (topic: string) => Effect.Effect<void, RelayError>;
  readonly changes: Stream.Stream<State>;
}>;
export declare class Relay extends Relay_base {}
export type { Incoming, Outgoing, State };

// named above: server/limits
export interface Limits {
  readonly message?: number;
  readonly keptFor?: Duration.Input;
  readonly tokenLife?: Duration.Input;
  readonly messagesPerTopic?: number;
  readonly size?: number;
  readonly unacknowledged?: number;
  readonly sockets?: number;
  readonly socketsPerClient?: number;
  readonly topics?: number;
  readonly topicsPerSocket?: number;
  readonly requestsPerSecond?: number;
}

// named above: wallet/estimate
export declare const estimate: (request: Request) => Effect.Effect<{
  readonly fee: bigint;
  readonly maxFee: bigint;
  readonly request: Request;
}, Tx.Reverted<never> | Tx.Unsupported | Signer.Error | Abi.Error | Transport.Error | Transport.UnknownChain, Transport.Chains>;

// named above: wallet/handle
type Needs = Wallet | Signer.Signer | Signer.Sender | Transport.Chains;
export declare const handle: (request: Request) => Effect.Effect<object | string | number | boolean | null, Refusal, Needs>;
export declare const answer: (request: Request) => Effect.Effect<boolean, never, Needs>;

// named above: wallet/methods
export declare const methods: ReadonlyArray<string>;

// named above: wallet/run
export declare const run: <R1, R2>(handlers: {
  readonly onProposal: (proposal: Proposal) => Effect.Effect<unknown, unknown, R1>;
  readonly onRequest: (request: Request) => Effect.Effect<unknown, unknown, R2>;
}) => Effect.Effect<never, never, Wallet | Signer.Signer | Signer.Sender | Transport.Chains | R1 | R2>;

// named above: wallet/service
declare const Wallet_base: Context.ServiceClass<Wallet, "@ethect/walletconnect/Wallet", {
  readonly pair: (uri: string) => Effect.Effect<void, WalletConnectError | RelayError>;
  readonly proposals: Stream.Stream<Proposal>;
  readonly requests: Stream.Stream<Request>;
  readonly sessions: Effect.Effect<ReadonlyArray<Session>, WalletConnectError>;
  readonly changes: Stream.Stream<ReadonlyArray<Session>>;
  readonly ended: Stream.Stream<Ended>;
  readonly batches: {
    readonly get: (session: Session, id: string) => Effect.Effect<Batch | undefined, WalletConnectError>;
    readonly set: (session: Session, batch: Batch) => Effect.Effect<void>;
    readonly remove: (session: Session, id: string) => Effect.Effect<void>;
  };
}>;
export declare class Wallet extends Wallet_base {}
export type { Ask, Batch, Ended, Offer, Proposal, Request, Session };

// named above: wallet/unattended
export declare const unattended: ({ chains }: {
  readonly chains: ReadonlyArray<Chain.Chain>;
}) => Effect.Effect<never, never, Wallet | Signer.Signer | Signer.Sender | Transport.Chains>;
