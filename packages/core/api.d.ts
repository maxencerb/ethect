// What @ethect/core exports. Written by `vp run api`.

// @ethect/core/Abi
type Types = ReadonlyArray<Type<any, any>>;
export type Value = bigint | boolean | string | ReadonlyArray<Value> | {
  readonly [name: string]: Value;
};
export interface Type<out T, out E = never> extends Pipeable.Pipeable {
  readonly [TypeId]: Codec<T, E>;
}
export interface Reference<out T, out E = never> extends Type<T, E> {
  readonly reference: true;
}
export interface Indexed<out T, out E = never> extends Type<T, E> {
  readonly indexed: true;
  readonly hashed?: Type<any, any>;
}
export type Fields = {
  readonly [name: string]: Type<any, any>;
};
export declare const encode: {
  <T, E>(type: Type<T, E>, value: NoInfer<T>): Effect.Effect<Hex, AbiError | E>;
  <const Items extends Types>(types: Items, values: NoInfer<Values<Items>>): Effect.Effect<Hex, AbiError | ErrorOf<Items>>;
};
export declare const encodeResult: {
  <T, E>(type: Type<T, E>, value: NoInfer<T>): Result.Result<Hex, AbiError | E>;
  <const Items extends Types>(types: Items, values: NoInfer<Values<Items>>): Result.Result<Hex, AbiError | ErrorOf<Items>>;
};
export declare const encodePacked: <const Items extends Types>(types: Items, values: NoInfer<Values<Items>>) => Effect.Effect<Hex, AbiError | ErrorOf<Items>>;
export declare const encodePackedResult: <const Items extends Types>(types: Items, values: NoInfer<Values<Items>>) => Result.Result<Hex, AbiError | ErrorOf<Items>>;
export declare const decode: {
  <T, E>(type: Type<T, E>, data: Hex): Effect.Effect<T, AbiError | E>;
  <const Items extends Types>(types: Items, data: Hex): Effect.Effect<Values<Items>, AbiError | ErrorOf<Items>>;
};
export declare const decodeResult: {
  <T, E>(type: Type<T, E>, data: Hex): Result.Result<T, AbiError | E>;
  <const Items extends Types>(types: Items, data: Hex): Result.Result<Values<Items>, AbiError | ErrorOf<Items>>;
};
export { Class, AbiError as Error, type FromJson, address, array, bool, bytes, bytes1, bytes10, bytes11, bytes12, bytes13, bytes14, bytes15, bytes16, bytes17, bytes18, bytes19, bytes2, bytes20, bytes21, bytes22, bytes23, bytes24, bytes25, bytes26, bytes27, bytes28, bytes29, bytes3, bytes30, bytes31, bytes32, bytes4, bytes5, bytes6, bytes7, bytes8, bytes9, fromJson, fromSchema, indexed, int104, int112, int120, int128, int136, int144, int152, int16, int160, int168, int176, int184, int192, int200, int208, int216, int224, int232, int24, int240, int248, int256, int32, int40, int48, int56, int64, int72, int8, int80, int88, int96, map, mapOrFail, oneOf, parse, schema, string, struct, tuple, uint104, uint112, uint120, uint128, uint136, uint144, uint152, uint16, uint160, uint168, uint176, uint184, uint192, uint200, uint208, uint216, uint224, uint232, uint24, uint240, uint248, uint256, uint32, uint40, uint48, uint56, uint64, uint72, uint8, uint80, uint88, uint96 };

// @ethect/core/Blob
export declare const gasPerBlob = 131072n;
export declare const maxPerTransaction = 6;
export declare const fromBytes: (bytes: Uint8Array) => ReadonlyArray<Hex>;
export declare const toBytesResult: (blobs: ReadonlyArray<Hex>) => Result.Result<Uint8Array, BlobError>;
export declare const toBytes: (blobs: ReadonlyArray<Hex>) => Effect.Effect<Uint8Array, BlobError>;
export declare const kzg: <E, R>(load: Effect.Effect<KzgLibrary, E, R>) => Layer.Layer<Kzg, E, Exclude<R, Scope.Scope>>;
export declare const sidecar: (blobs: ReadonlyArray<Hex>) => Effect.Effect<Sidecar, BlobError, Kzg>;
export declare const versionedHash: (commitment: Uint8Array) => Hash;
export declare const attachResult: (raw: Hex, sidecar: Sidecar) => Result.Result<Hex, BlobError>;
export declare const attach: (raw: Hex, sidecar: Sidecar) => Effect.Effect<Hex, BlobError>;
export declare const detachResult: (raw: Hex) => Result.Result<{
  readonly raw: Hex;
  readonly sidecar: Sidecar;
}, BlobError>;
export declare const detach: (raw: Hex) => Effect.Effect<{
  readonly raw: Hex;
  readonly sidecar: Sidecar;
}, BlobError>;
export declare const beacon: (url: Url) => Layer.Layer<Source, never, HttpClient.HttpClient>;
export declare const checked: <E, R>(source: Layer.Layer<Source, E, R>) => Layer.Layer<Source, E, R | Kzg>;
export declare const ofTransaction: (hash: Hash) => Effect.Effect<ReadonlyArray<Hex>, BlobError | Error, Source | Transport>;
export { BlobError as Error, Kzg, type KzgLibrary, Sidecar, Source };

// @ethect/core/Call
export interface View<out A = unknown, out E = never, out F = never> {
  readonly to: Address;
  readonly data: Data<A, E, "view" | "pure", F>;
  readonly value?: undefined;
}
export interface Read<out A = unknown, out E = never, out F = never> extends View<A, E, F>, Effect.Effect<A, E | F | Error, Reader | Transport> {}
export interface Write<out A = unknown, out E = never, out M extends Mutability = "nonpayable", out F = never> extends Pipeable.Pipeable {
  readonly to: Address;
  readonly data: Data<A, E, M, F>;
  readonly value?: M extends "payable" ? bigint | undefined : undefined;
}
export interface CreationData<out A = Hex, out E = never, out M extends Mutability = Mutability, out F = never> extends Data<A, E, M, F> {
  readonly bytecode: string;
}
export interface Creation<out E = never, out M extends "payable" | "nonpayable" = "nonpayable", out F = never> extends Pipeable.Pipeable {
  readonly to?: undefined;
  readonly data: CreationData<Hex, E, M, F>;
  readonly value?: M extends "payable" ? bigint | undefined : undefined;
}
export type Of<D> = D extends Data<infer A, infer E, infer M, infer F> ? M extends "view" | "pure" ? Read<A, E, F> : Write<A, E, M, F> : never;
export interface Raw {
  readonly to?: Address | undefined;
  readonly data: Hex;
}
export type Call<A = unknown, E = never, F = never> = {
  readonly to: Address;
  readonly data: Data<A, E, "payable", F>;
  readonly value?: bigint | undefined;
} | {
  readonly to: Address;
  readonly data: Data<A, E, Mutability, F>;
  readonly value?: undefined;
} | {
  readonly to?: undefined;
  readonly data: CreationData<A, E, "payable", F>;
  readonly value?: bigint | undefined;
} | {
  readonly to?: undefined;
  readonly data: CreationData<A, E, Mutability, F>;
  readonly value?: undefined;
} | {
  readonly to: Address;
  readonly data?: Hex | undefined;
  readonly value?: bigint | undefined;
} | {
  readonly to?: Address | undefined;
  readonly data: Hex;
  readonly value?: bigint | undefined;
};
export type Error = Revert | AbiError | Error$1;
export declare const Error: Schema.Union<readonly [Schema.Codec<RevertReason, {
  readonly _tag: string;
}, never, never>, Schema.Codec<RevertPanic, {
  readonly _tag: string;
}, never, never>, Schema.Codec<RevertUnknown, {
  readonly _tag: string;
}, never, never>, Schema.Codec<AbiError, {
  readonly _tag: string;
}, never, never>, Schema.Codec<RpcError, {
  readonly _tag: string;
}, never, never>, Schema.Codec<TransportError, {
  readonly _tag: string;
}, never, never>]>;
export interface Encoded {
  readonly to: Address | undefined;
  readonly data: Hex;
  readonly value: bigint;
}
export interface ReadOptions {
  readonly block?: BlockId;
  readonly from?: Address;
  readonly gas?: bigint;
  readonly stateOverride?: StateOverride;
  readonly blockOverride?: BlockOverride;
  readonly batch?: boolean;
  readonly fresh?: boolean;
  readonly cache?: boolean;
}
export interface Batching {
  readonly window?: Duration.Input;
  readonly maxCalls?: number;
  readonly maxBytes?: number;
  readonly maxGas?: bigint;
  readonly multicall?: Address | "deployless";
}
export interface CcipRead {
  readonly hosts?: ReadonlyArray<string> | undefined;
}
export interface Request {
  readonly to: Address | undefined;
  readonly data: Hex;
  readonly block: BlockId;
  readonly from?: Address;
  readonly gas?: bigint;
  readonly stateOverride?: StateOverride;
  readonly blockOverride?: BlockOverride;
  readonly batch: boolean;
  readonly weight?: bigint;
  readonly state?: State;
  readonly follow?: false;
}
export type State = {
  readonly reads: StateReads;
} & ({
  readonly _tag: "BlockNumber" | "Timestamp" | "ChainId" | "BaseFee" | "GasLimit";
} | {
  readonly _tag: "Balance";
  readonly account: Address;
} | {
  readonly _tag: "BlockHash";
  readonly block: bigint;
});
export interface Reader {
  readonly read: {
    <A, E, F>(call: View<A, E, F>, options?: ReadOptions): Effect.Effect<A, E | F | Error, Transport>;
    (call: Raw, options?: ReadOptions): Effect.Effect<Hex, Error, Transport>;
  };
  readonly call: (request: Request) => Effect.Effect<Hex, RevertUnknown | Error$1, Transport>;
  readonly callMany?: (requests: ReadonlyArray<Request>) => Effect.Effect<ReadonlyArray<Result.Result<Hex, RevertUnknown>>, Error$1, Transport>;
}
export declare const Reader: Context.Service<Reader, Reader>;
export declare const key: (call: Call<any, any, any>) => string;
export declare const encode: <F = never>(call: Call<any, any, F>) => Effect.Effect<Encoded, AbiError | F>;
export declare const raw: (call: Raw) => RawRead;
export interface RawRead extends Raw, Effect.Effect<Hex, Error, Reader | Transport> {}
export declare const block: (at: BlockId) => (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>);
export declare const from: (sender: Address) => (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>);
export declare const gas: (limit: bigint) => (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>);
export declare const stateOverride: (state: StateOverride) => (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>);
export declare const blockOverride: (fields: BlockOverride) => (<A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>);
export declare const unbatched: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const fresh: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const uncached: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export { type Answers, type Caching, type Calls, type Dehydrated, type Failed, type Failures, type FunctionCaching, type How, type Outcomes, type Rule, type Store, all, attribution, balance, baseFee, batching, blockHash, blockNumber, cacheKey, cacheOf, caching, callOf, ccipRead, chainId, contractTags, dehydrate, direct, forget, gasLimit, hydrate, reader, recorded, rule, suffix, timestamp };

// @ethect/core/Block
export interface Head {
  readonly number: bigint;
  readonly hash: Hash;
  readonly parentHash: Hash;
  readonly timestamp: bigint;
  readonly baseFeePerGas?: bigint;
}
export declare const Interval: Context.Reference<Duration.Input | "auto">;
export declare const watch: Stream.Stream<Head, Error, Transport>;
export declare const refresh: <A, E, R>(run: (head: Head) => Effect.Effect<A, E, R>) => Stream.Stream<Result.Result<A, E | Error>, never, R | Transport>;
export { BlockNotFound as NotFound, Retry, at };

// @ethect/core/Chain
export interface Deployment {
  readonly address: Address;
  readonly blockCreated: bigint;
}
export interface OpStackContracts {
  readonly portal: Address;
  readonly l1StandardBridge: Address;
}
export interface Fields {
  readonly id: number;
  readonly name: string;
  readonly icon?: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
  readonly rpc: {
    readonly http: ReadonlyArray<string>;
    readonly webSocket?: ReadonlyArray<string>;
  };
  readonly explorers?: ReadonlyArray<{
    readonly name: string;
    readonly url: string;
  }>;
  readonly blockTime?: Duration.Duration;
  readonly contracts?: {
    readonly multicall3?: Deployment;
    readonly ensUniversalResolver?: Deployment;
  };
  readonly testnet?: boolean;
  readonly local?: boolean;
  readonly sourceId?: number;
  readonly opStack?: OpStackContracts;
}
export interface Chain extends Fields, Pipeable.Pipeable {}
export interface OpStack extends Chain {
  readonly sourceId: number;
  readonly opStack: OpStackContracts;
}
export declare const make: {
  (fields: Fields & Pick<OpStack, "sourceId" | "opStack">): OpStack;
  (fields: Fields): Chain;
};

// @ethect/core/chains
export * from "./chains/mainnet.mjs";
export * from "./chains/sepolia.mjs";
export * from "./chains/hoodi.mjs";
export * from "./chains/base.mjs";
export * from "./chains/baseSepolia.mjs";
export * from "./chains/optimism.mjs";
export * from "./chains/optimismSepolia.mjs";
export * from "./chains/unichain.mjs";
export * from "./chains/unichainSepolia.mjs";
export * from "./chains/arbitrum.mjs";
export * from "./chains/arbitrumSepolia.mjs";
export * from "./chains/polygon.mjs";
export * from "./chains/polygonAmoy.mjs";
export * from "./chains/bsc.mjs";
export * from "./chains/bscTestnet.mjs";
export * from "./chains/avalanche.mjs";
export * from "./chains/avalancheFuji.mjs";
export * from "./chains/gnosis.mjs";
export * from "./chains/gnosisChiado.mjs";
export * from "./chains/linea.mjs";
export * from "./chains/lineaSepolia.mjs";
export * from "./chains/scroll.mjs";
export * from "./chains/mantle.mjs";
export * from "./chains/mantleSepoliaTestnet.mjs";
export * from "./chains/celo.mjs";
export * from "./chains/celoSepolia.mjs";
export * from "./chains/worldchain.mjs";
export * from "./chains/worldchainSepolia.mjs";
export * from "./chains/ink.mjs";
export * from "./chains/inkSepolia.mjs";
export * from "./chains/soneium.mjs";
export * from "./chains/soneiumMinato.mjs";
export * from "./chains/zora.mjs";
export * from "./chains/zoraSepolia.mjs";
export * from "./chains/katana.mjs";
export * from "./chains/berachain.mjs";
export * from "./chains/berachainBepolia.mjs";
export * from "./chains/sonic.mjs";
export * from "./chains/sonicTestnet.mjs";
export * from "./chains/monad.mjs";
export * from "./chains/monadTestnet.mjs";
export * from "./chains/hyperEvm.mjs";
export * from "./chains/plasma.mjs";
export * from "./chains/plasmaTestnet.mjs";
export * from "./chains/robinhood.mjs";
export * from "./chains/robinhoodTestnet.mjs";
export * from "./chains/arc.mjs";
export * from "./chains/arcTestnet.mjs";
export * from "./chains/stable.mjs";
export * from "./chains/stableTestnet.mjs";
export * from "./chains/xLayer.mjs";
export * from "./chains/flare.mjs";
export * from "./chains/cronos.mjs";
export * from "./chains/rootstock.mjs";
export * from "./chains/rise.mjs";
export * from "./chains/morph.mjs";
export * from "./chains/sei.mjs";
export * from "./chains/fraxtal.mjs";
export * from "./chains/megaeth.mjs";
export * from "./chains/ronin.mjs";
export * from "./chains/pulsechain.mjs";
export * from "./chains/injective.mjs";
export * from "./chains/etherlink.mjs";
export * from "./chains/immutableZkEvm.mjs";
export * from "./chains/manta.mjs";
export * from "./chains/taiko.mjs";
export * from "./chains/opBNB.mjs";
export * from "./chains/kaia.mjs";
export * from "./chains/apeChain.mjs";
export * from "./chains/coreDao.mjs";
export * from "./chains/kava.mjs";
export * from "./chains/flowMainnet.mjs";
export * from "./chains/citrea.mjs";
export * from "./chains/fluent.mjs";
export * from "./chains/aurora.mjs";
export * from "./chains/anvil.mjs";

// @ethect/core/coinbase
export * as CoinbaseWallet from "./coinbase/CoinbaseWallet.mjs";
export * as Popup from "./coinbase/Popup.mjs";

// @ethect/core/coinbase/CoinbaseWallet
export interface Options {
  readonly metadata: {
    readonly name: string;
    readonly icons?: ReadonlyArray<string>;
  };
  readonly chains: readonly [Chain, ...ReadonlyArray<Chain>];
  readonly url?: string;
  readonly loadTimeout?: Duration.Input;
}
export interface Blocked {
  readonly method: string;
  readonly message: string;
  readonly open: Effect.Effect<void>;
  readonly cancel: Effect.Effect<void>;
}
declare const CoinbaseWallet_base: Context.ServiceClass<CoinbaseWallet, "@ethect/core/coinbase/CoinbaseWallet", {
  readonly provider: Provider;
  readonly blocked: Stream.Stream<Option.Option<Blocked>>;
  readonly disconnect: Effect.Effect<void>;
  readonly cancel: Effect.Effect<void>;
  readonly listed: boolean;
}>;
export declare class CoinbaseWallet extends CoinbaseWallet_base {}
export declare const onPopup: {
  (options: Omit<Options, "chains"> & {
    readonly chains?: undefined;
  }): Layer.Layer<CoinbaseWallet, never, Popup | KeyValueStore | HttpClient.HttpClient | Chains>;
  (options: Options): Layer.Layer<CoinbaseWallet, never, Popup | KeyValueStore | HttpClient.HttpClient>;
};
export declare const layer: {
  (options: Omit<Options, "chains"> & {
    readonly chains?: undefined;
  }): Layer.Layer<CoinbaseWallet, never, KeyValueStore | HttpClient.HttpClient | Chains>;
  (options: Options): Layer.Layer<CoinbaseWallet, never, KeyValueStore | HttpClient.HttpClient>;
};
export declare const id = "com.coinbase.keys";
export declare const wallets: Layer.Layer<Wallets, never, CoinbaseWallet>;
export declare const blocked: Stream.Stream<Option.Option<Blocked>, never, CoinbaseWallet>;
export declare const provider: Effect.Effect<Provider, never, CoinbaseWallet>;

// @ethect/core/coinbase/Popup
declare const Refused_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "PopupRefused";
} & Readonly<A>;
export declare class Refused extends Refused_base<{
  readonly message: string;
  readonly clicked?: boolean;
}> {}
export interface Page {
  readonly post: (message: unknown) => Effect.Effect<void>;
  readonly focus: Effect.Effect<void>;
  readonly closed: Effect.Effect<boolean>;
}
declare const Popup_base: Context.ServiceClass<Popup, "@ethect/core/coinbase/Popup", {
  readonly available: boolean;
  readonly open: (url: URL, receive: (message: unknown) => void) => Effect.Effect<Page, Refused, Scope.Scope>;
}>;
export declare class Popup extends Popup_base {}
export declare const browser: Layer.Layer<Popup>;

// @ethect/core/Contract
export type Overloaded<Name extends string, Variants extends Any$3> = {
  (...args: Parameters<Variants>): ReturnType<Variants>;
  readonly name: Name;
  readonly signature?: undefined;
} & {};
export type Definition = Any$3 | Overloaded<string, Any$3> | Any$2 | Any$1;
export type Any = {
  readonly [key: string]: Definition;
} | ((to: Address) => object);
type FunctionIn<D> = Extract<D, Any$3 | Overloaded<string, Any$3>>;
export type Bound<C> = { readonly [K in keyof C as [FunctionIn<C[K]>] extends [never] ? never : K]: FunctionIn<C[K]> extends ((...args: infer Args) => infer D) ? (...args: Args) => Of<D> : never; };
export type At<C> = ((to: Address) => Bound<C>) & C;
export type Functions<C> = { readonly [K in keyof C as C[K] extends Any$3 | Overloaded<string, Any$3> ? K : never]: C[K]; } & {};
export type Events<C> = { readonly [K in keyof C as C[K] extends Any$2 ? K : never]: C[K]; } & {};
export type Errors<C> = { readonly [K in keyof C as C[K] extends Any$3 | Overloaded<string, Any$3> | Any$2 ? never : K]: C[K]; } & {};
type Thrown<C> = InstanceType<Extract<Errors<C>[keyof Errors<C>], Any$1>>;
type FailingData<D, E> = D extends Data<infer A, infer Own, infer M, infer Types> ? Data<A, Own | E, M, Types> : D;
type Failing<F, E> = F extends Fn<infer Name, infer Args, infer A, infer Own, infer M, infer Types> ? Fn<Name, Args, A, Own | E, M, Types> : F extends {
  (...args: infer Args): infer D;
  readonly name: infer Name;
  readonly signature?: undefined;
} ? {
  (...args: Args): FailingData<D, E>;
  readonly name: Name;
  readonly signature?: undefined;
} : F;
type Placed<D> = D extends Any$3 | Overloaded<string, Any$3> ? `function ${D["name"]}(${string}` : D extends Any$2 ? `event ${string}` : `error ${string}`;
type Then<D> = D extends {
  readonly then: infer T;
} ? { readonly [K in Placed<T>]: Failing<T, Thrown<D>>; } : {};
type Made<D> = { readonly [K in keyof D as K extends "then" ? never : K]: Failing<D[K], Thrown<D>>; } & Then<D> & {};
type NameOf<Key> = Key extends `${"function" | "event" | "error"} ${infer Name}(${string}` ? Name : Key extends `${infer Name}(${string}` ? Name : Key;
type Keys<Own, More> = Exclude<keyof Own, NameOf<keyof More> | `${NameOf<keyof More> & string}(${string}` | `${"function" | "event" | "error"} ${NameOf<keyof More> & string}(${string}`> | keyof More;
type Under<Own, More, K> = K extends keyof More ? More[K] : K extends keyof Own ? Own[K] : never;
export type Extended<Base, More> = Made<{ readonly [K in Keys<Base, More>]: Under<Base, More, K>; }>;
export declare const make: <const D extends Any>(definitions: D) => At<Made<D>>;
export declare const extend: <const Base extends Any, const More extends Any>(base: Base, more: More) => At<Extended<Base, More>>;
export type Rules<C> = { readonly [K in keyof Functions<C> as K extends "then" | `${"" | "function "}then(${string}` ? never : K]?: C[K & keyof C] extends Any$3 ? RulesOf<C[K & keyof C]> : never; } & {};
export type Ruled<D, R> = { readonly [K in keyof D as K extends "then" ? never : K]: K extends keyof R ? R[K] extends {
  readonly sideEffects: false;
} ? Failing<D[K], Thrown<D>> extends Fn<infer Name, infer Args, infer A, infer E, "nonpayable", infer T> ? Fn<Name, Args, A, E, "view", T> : Failing<D[K], Thrown<D>> : Failing<D[K], Thrown<D>> : Failing<D[K], Thrown<D>>; } & Then<D> & {};
export declare const rules: <const C extends Any, const R extends Rules<C> & { readonly [K in Exclude<keyof R, keyof Rules<C>>]: never; }>(contract: C, rules: R) => At<Ruled<C, R>>;

// @ethect/core/Err
export type Any = new (value: any) => Cause.YieldableError & {
  readonly _tag: string;
};
export type Instance<Name extends string, Values> = Cause.YieldableError & Values & {
  readonly _tag: Name;
};
export interface Class<Name extends string, Values> {
  new (...values: [keyof Values] extends [never] ? [values?: {}] : [values: Values]): Instance<Name, Values>;
  readonly signature: string;
  readonly selector: Hex;
}
export interface Declared<out E> {
  new (value: any): E;
  readonly signature: string;
  readonly selector: Hex;
}
export declare const make: <const Name extends string, const F extends Fields = {}>(name: Name, fields?: F & Solidity<F>) => Class<Name, ErrorFieldsOf<F>>;
export declare const of: <const C extends ReadonlyArray<Call<any, any, any>>>(calls: C) => ReadonlyArray<Declared<C[number] extends (infer U) ? U extends {
  readonly data: Data<any, infer E, any, any>;
} ? E : never : never>>;
export declare const isErr: (definition: unknown) => definition is Any;
export declare const decode: <const Errors extends ReadonlyArray<new (value: any) => unknown>>(errors: Errors, data: Hex) => InstanceType<Errors[number]> | Revert;
export declare const encode: (error: Cause.YieldableError & {
  readonly _tag: string;
}) => Effect.Effect<Hex, AbiError>;
export { type Schemable, schema };

// @ethect/core/Ev
export declare const ether: Address;
export interface Log extends Omit<Log$1, "blockHash" | "blockNumber" | "transactionHash" | "logIndex" | "removed"> {
  readonly blockHash: Hash;
  readonly blockNumber: bigint;
  readonly transactionHash: Hash;
  readonly logIndex: number;
  readonly removed: boolean;
}
export interface Emitted {
  readonly log: Log;
}
export type Any = (new (value: any) => Emitted & {
  readonly _tag: string;
}) & {
  readonly indexed: object;
};
export type Events = Any | ReadonlyArray<Any>;
export type Of<E> = E extends ReadonlyArray<infer One extends Any> ? InstanceType<One> : E extends Any ? InstanceType<E> : never;
type ValueOf<T> = T extends Type<infer V, any> ? V : never;
type FieldsOf<F> = { readonly [K in keyof F as K]: ValueOf<F[K]>; } & {};
export type FilterError<E extends Events> = E extends Any ? ErrorOf<E["indexed"]> : never;
export interface Filter<E extends Events> {
  readonly address?: Address | ReadonlyArray<Address>;
  readonly args?: E extends Any ? { readonly [K in keyof E["indexed"]]?: ValueOf<E["indexed"][K]> | ReadonlyArray<ValueOf<E["indexed"][K]>>; } : never;
  readonly fromBlock?: BlockId;
  readonly toBlock?: BlockId;
  readonly maxRange?: number;
}
export interface Cursor {
  readonly toBlock: bigint;
  readonly hash: Hash;
}
export interface Page<E extends Events> extends Cursor {
  readonly fromBlock: bigint;
  readonly replaces: boolean;
  readonly head: bigint;
  readonly ends: ReadonlyArray<Cursor>;
  readonly events: ReadonlyArray<Of<E>>;
}
export interface WatchOptions<E extends Events> extends Omit<Filter<E>, "toBlock"> {
  readonly confirmations?: number | "safe" | "finalized";
  readonly interval?: Duration.Input;
  readonly retry?: Schedule.Schedule<unknown, Error>;
}
export interface PagesOptions<E extends Events> extends WatchOptions<E> {
  readonly toBlock?: bigint;
  readonly after?: ReadonlyArray<Cursor>;
}
export interface Source {
  readonly logs: (filter: Asked) => Stream.Stream<Log$1, Error | EvReplaced, Transport>;
}
export declare const Source: Context.Reference<Source>;
export declare const make: <const Name extends string, const F extends Fields = {}, const Anonymous extends boolean = false>(name: Name, fields?: F & Solidity<F>, options?: {
  readonly anonymous?: Anonymous;
}) => (new (value: FieldsOf<F> & Emitted) => FieldsOf<F> & Emitted & {
  readonly _tag: Name;
}) & {
  readonly signature: string;
  readonly topic: Anonymous extends true ? undefined : Hash;
  readonly indexed: IndexedOf<F>;
};
export declare const isEv: (definition: unknown) => definition is Any;
export declare const decode: {
  <const E extends Events>(events: E, logs: ReadonlyArray<Log$1>): ReadonlyArray<Of<E>>;
  <const E extends Readonly<Record<string, Any>>>(events: E, logs: ReadonlyArray<Log$1>): { readonly [K in keyof E]: ReadonlyArray<InstanceType<E[K]>>; };
};
export declare const encode: <E extends Any>(event: E, fields: E extends (new (value: (infer Fields) & Emitted) => any) ? Fields : never) => Effect.Effect<{
  readonly topics: ReadonlyArray<Hex>;
  readonly data: Hex;
}, AbiError>;
export { EvReplaced as Replaced, filter, logs, pages, polling, subscription, watch };

// @ethect/core/Fn
export type Mutability = "pure" | "view" | "nonpayable" | "payable";
export type Reading = "view" | "pure";
export interface Fn<Name extends string, Args extends ReadonlyArray<unknown>, A, E, M extends Mutability, F = never> {
  (...args: Args): Data<A, E, M, F>;
  readonly name: Name;
  readonly signature: string;
  readonly selector: Hex;
  readonly mutability: M;
  readonly [TypeId]: Definition<F>;
}
export interface Data<out A, out E = never, out M extends Mutability = Mutability, out F = never> {
  readonly fn: Fn<string, any, A, E, M, F>;
  readonly args: ReadonlyArray<unknown>;
  readonly suffix?: Hex | undefined;
  at(to: Address): M extends "view" | "pure" ? Read<A, E, F> : Write<A, E, M, F>;
}
export type Any = Fn<string, any, any, any, any, any>;
export type Failure<E, F = never> = E | F | Revert | AbiError;
export interface Cache<A, E> {
  readonly capacity?: number | undefined;
  readonly timeToLive?: Duration.Input | ((exit: Exit.Exit<A, E>) => Duration.Input) | undefined;
}
interface Reads<A, E> {
  readonly cache?: Cache<A, E> | undefined;
  readonly gas?: bigint | undefined;
}
export interface Rules<A, E> extends Reads<A, E> {
  readonly sideEffects?: never;
}
export interface NoSideEffects<A, E> extends Reads<A, E> {
  readonly sideEffects: false;
}
export type RulesOf<F> = F extends Fn<string, any, infer A, infer E, infer M, infer T> ? [M] extends [Reading] ? Rules<A, Failure<E, T>> : [M] extends ["nonpayable"] ? NoSideEffects<A, Failure<E, T>> : never : never;
type Define<M extends Mutability, Names extends ReadonlyArray<unknown>> =
<const Name extends string, const Inputs extends ReadonlyArray<Type<any, any>> = readonly [], const Outputs extends Type<any, any> | ReadonlyArray<Type<any, any>> | Fields | undefined = readonly [], const Errors extends ReadonlyArray<Any$1> = readonly []>(name: Name, ...definition: Defined<Names, Inputs, {
  readonly inputs?: Inputs & Matching<Values<Inputs>, Names>;
  readonly outputs?: Outputs;
  readonly output?: "It is `outputs`, for one value too";
  readonly errors?: Errors;
  readonly cache?: M extends Reading ? Cache<Returned<Outputs>, Failure<InstanceType<Errors[number]>, ErrorOf<Inputs> | Refusals<Outputs>>> : never;
  readonly gas?: M extends Reading ? bigint : never;
}>) => Fn<Name, Taken<Inputs, Names>, Returned<Outputs>, InstanceType<Errors[number]>, M, ErrorOf<Inputs> | Refusals<Outputs>>;
interface Definer<M extends Mutability> extends Define<M, Unnamed> {
  <Names extends ReadonlyArray<unknown> = Unnamed>(): Define<M, Names>;
}
type Returned<Outputs> = Outputs extends Type<infer A, any> ? A : [keyof Outputs] extends [never] ? void : Outputs extends readonly [] ? void : Outputs extends ReadonlyArray<unknown> ? Values<Outputs> : TypeOf<Outputs>;
type Refusals<Outputs> = Outputs extends Type<any, infer E> ? E : ErrorOf<Outputs>;
type Taken<Inputs, Names extends ReadonlyArray<unknown>> = Inputs extends (infer Types extends ReadonlyArray<unknown>) ? Named<Values<Types>, Names> : never;
export declare const pure: Definer<"pure">;
export declare const view: Definer<"view">;
export declare const nonpayable: Definer<"nonpayable">;
export declare const payable: Definer<"payable">;
export declare const isFn: (definition: unknown) => definition is Any;
export declare const encodeCall: <F>(data: Data<any, any, any, F>) => Effect.Effect<Hex, AbiError | F>;
export declare const decodeOutput: <A, F>(fn: Fn<string, any, A, any, any, F>, data: Hex) => Effect.Effect<A, AbiError | F>;
export declare const encodeOutput: <A, F>(fn: Fn<string, any, A, any, any, F>, output: NoInfer<A>) => Effect.Effect<Hex, AbiError | F>;
export type Called<F extends Any> = F extends Fn<infer Name, infer Args, any, any, any, any> ? {
  readonly name: Name;
  readonly fn: F;
  readonly args: Args;
} : never;
export declare const decodeCall: <const Functions extends ReadonlyArray<Any>>(functions: Functions, data: Hex) => Effect.Effect<Called<Functions[number]>, AbiError | (Functions[number] extends (infer Each) ? Each extends Fn<string, any, any, any, any, infer F> ? 0 extends 1 & F ? never : F : never : never)>;
export interface RulesBy<A, E> {
  readonly view: Rules<A, E>;
  readonly pure: Rules<A, E>;
  readonly nonpayable: NoSideEffects<A, E>;
}
export interface ReadAs<M> {
  readonly view: M;
  readonly pure: M;
  readonly nonpayable: "view";
}
export declare const rules: <Name extends string, Args extends ReadonlyArray<unknown>, A, E, M extends Reading | "nonpayable", T>(fn: Fn<Name, Args, A, E, M, T>, rules: RulesBy<A, Failure<E, T>>[M]) => Fn<Name, Args, A, E, ReadAs<M>[M], T>;
export interface FirstOfOptions<A, E> {
  readonly ask?: "together" | "inTurn" | undefined;
  readonly cache?: Cache<A, E> | undefined;
}
export type FirstOf<F extends ReadonlyArray<Any>> = Fn<F[0]["name"], Parameters<F[0]>, F[number] extends Fn<string, any, infer A, any, any, any> ? A : never, F[number] extends Fn<string, any, any, infer E, any, any> ? E : never, "view", F[number] extends Fn<string, any, any, any, any, infer T> ? T : never>;
export declare const firstOf: <const F extends readonly [Fn<string, any, any, any, Reading, any>, ...Array<Fn<string, any, any, any, Reading, any>>]>(functions: F & { readonly [I in keyof F]: [Parameters<F[I]>] extends [Parameters<F[0]>] ? Fn<string, Parameters<F[0]>, any, any, Reading, any> : never; }, options?: FirstOfOptions<F[number] extends Fn<string, any, infer A, any, any, any> ? A : never, Failure<F[number] extends Fn<string, any, any, infer E, any, any> ? E : never, F[number] extends Fn<string, any, any, any, any, infer T> ? T : never>>) => FirstOf<F>;
export { optional, parse };

// @ethect/core/Revert
declare const RevertReason_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RevertReason";
} & Readonly<A>;
declare class RevertReason extends RevertReason_base<{
  readonly message: string;
}> {}
declare const RevertPanic_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RevertPanic";
} & Readonly<A>;
declare class RevertPanic extends RevertPanic_base<{
  readonly code: number;
}> {
  get message(): string;
}
declare const RevertUnknown_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RevertUnknown";
} & Readonly<A>;
declare class RevertUnknown extends RevertUnknown_base<{
  readonly selector: Hex;
  readonly data: Hex;
  readonly cause?: Error;
}> {
  get message(): string;
}
export type Revert = RevertReason | RevertPanic | RevertUnknown;
export { RevertPanic as Panic, RevertReason as Reason, RevertUnknown as Unknown };

// @ethect/core/Signature
export interface Signature {
  readonly r: bigint;
  readonly s: bigint;
  readonly yParity: 0 | 1;
}
export declare const toHex: (signature: Signature) => Hex;
export declare const fromHexResult: (signature: Hex) => Result.Result<Signature, SignatureError>;
export declare const fromHex: (signature: Hex) => Effect.Effect<Signature, SignatureError>;
export declare const toCompact: (signature: Signature) => Hex;
export declare const fromCompactResult: (compact: Hex) => Result.Result<Signature, SignatureError>;
export declare const fromCompact: (compact: Hex) => Effect.Effect<Signature, SignatureError>;
export declare const fromDerResult: (der: Hex | Uint8Array) => Result.Result<Hex, SignatureError>;
export declare const fromDer: (der: Hex | Uint8Array) => Effect.Effect<Hex, SignatureError>;
export type Unwrapped = {
  readonly factory: Address;
  readonly factoryData: Hex;
  readonly authorization?: undefined;
  readonly to?: undefined;
  readonly data?: undefined;
  readonly signature: Hex;
} | {
  readonly authorization: Authorization;
  readonly to: Address;
  readonly data: Hex;
  readonly factory?: undefined;
  readonly factoryData?: undefined;
  readonly signature: Hex;
} | {
  readonly factory?: undefined;
  readonly factoryData?: undefined;
  readonly authorization?: undefined;
  readonly to?: undefined;
  readonly data?: undefined;
  readonly signature: Hex;
};
export declare const unwrap: (signature: Hex) => Unwrapped;
export declare const hashMessage: (message: string | {
  readonly raw: Hex;
}) => Effect.Effect<Hash, SignatureError>;
export declare const hashTypedData: (data: TypedData) => Effect.Effect<Hash, SignatureError>;
export declare const recoverResult: (digest: Hash, signature: Hex | Signature) => Result.Result<Address, SignatureError>;
export declare const recover: (digest: Hash, signature: Hex | Signature) => Effect.Effect<Address, SignatureError>;
export declare const recoverPublicKeyResult: (digest: Hash, signature: Hex | Signature) => Result.Result<Hex, SignatureError>;
export declare const recoverPublicKey: (digest: Hash, signature: Hex | Signature) => Effect.Effect<Hex, SignatureError>;
export declare const recoverMessageResult: (message: string | {
  readonly raw: Hex;
}, signature: Hex | Signature) => Result.Result<Address, SignatureError>;
export declare const recoverMessage: (message: string | {
  readonly raw: Hex;
}, signature: Hex | Signature) => Effect.Effect<Address, SignatureError>;
export declare const recoverTypedDataResult: (data: TypedData, signature: Hex | Signature) => Result.Result<Address, SignatureError>;
export declare const recoverTypedData: (data: TypedData, signature: Hex | Signature) => Effect.Effect<Address, SignatureError>;
export declare const recoverAuthorizationResult: (authorization: Authorization) => Result.Result<Address, SignatureError>;
export declare const recoverAuthorization: (authorization: Authorization) => Effect.Effect<Address, SignatureError>;
export declare const verify: (claim: {
  readonly address: Address;
  readonly digest: Hash;
  readonly signature: Hex | Signature;
}) => Effect.Effect<boolean, Error, Transport>;
export declare const verifyMessage: (claim: {
  readonly address: Address;
  readonly message: string | {
    readonly raw: Hex;
  };
  readonly signature: Hex | Signature;
}) => Effect.Effect<boolean, Error, Transport>;
export declare const verifyTypedData: (claim: {
  readonly address: Address;
  readonly data: TypedData;
  readonly signature: Hex | Signature;
}) => Effect.Effect<boolean, Error, Transport>;
export { SignatureError as Error };

// @ethect/core/Transaction
export interface Unsigned extends Encoded, Omit<Fields, "sidecar"> {
  readonly chainId: number | undefined;
  readonly authorizationList?: List | undefined;
  readonly blobVersionedHashes?: ReadonlyArray<Hash> | undefined;
}
export interface Parsed {
  readonly transaction: Unsigned;
  readonly signature: Signature | undefined;
}
export declare const serializeResult: (transaction: Unsigned, signature?: Signature) => Result.Result<Hex, TransactionError>;
export declare const serialize: (transaction: Unsigned, signature?: Signature) => Effect.Effect<Hex, TransactionError>;
export declare const parseResult: (raw: Hex) => Result.Result<Parsed, TransactionError>;
export declare const parse: (raw: Hex) => Effect.Effect<Parsed, TransactionError>;
export declare const digestResult: (transaction: Unsigned) => Result.Result<Hash, TransactionError>;
export declare const digest: (transaction: Unsigned) => Effect.Effect<Hash, TransactionError>;
export declare const hashResult: (transaction: Unsigned, signature: Signature) => Result.Result<Hash, TransactionError>;
export declare const hash: (transaction: Unsigned, signature: Signature) => Effect.Effect<Hash, TransactionError>;
export declare const senderResult: (raw: Hex) => Result.Result<Address, TransactionError | SignatureError>;
export declare const sender: (raw: Hex) => Effect.Effect<Address, TransactionError | SignatureError>;
export { TransactionError as Error };

// @ethect/core/Delegation
export declare const get: (account: Address) => Effect.Effect<Option.Option<Address>, Error, Transport>;
export declare const fromCode: (code: Hex) => Option.Option<Address>;
export declare const toCode: (delegate: Address) => Hex;
export declare const digestResult: (authorization: UnsignedAuthorization | Authorization) => Result.Result<Hash, TransactionError>;
export declare const digest: (authorization: UnsignedAuthorization | Authorization) => Effect.Effect<Hash, TransactionError>;
export declare const check: (authorization: Authorization, options?: {
  readonly delegate: Address;
}) => Effect.Effect<Address, DelegationSkipped | Error, Transport>;
export declare const set: (delegate: Address) => Effect.Effect<Receipt, Failure<never>, Sender | Authorizer | Transport>;
export declare const revoke: Effect.Effect<Receipt, Failure<never>, Sender | Authorizer | Transport>;
export interface Execution extends Encoded {
  readonly to: Address;
}
export interface Delegate {
  readonly address: Address;
  readonly encode: (calls: ReadonlyArray<Execution>) => Effect.Effect<Hex, AbiError>;
}
export interface Known extends Delegate {
  readonly encode: (calls: ReadonlyArray<Encoded>) => Effect.Effect<Hex, AbiError>;
}
export interface Simple7702 extends Known {
  readonly address: Address & "0xe6cae83bde06e4c305530e199d7217f42808555b";
}
export declare const simple7702: Simple7702;
export interface Erc7821 extends Known {
  readonly encode: (calls: ReadonlyArray<Encoded>, options?: {
    readonly opData?: Hex;
  }) => Effect.Effect<Hex, AbiError>;
  readonly encodeBatches: (batches: ReadonlyArray<{
    readonly calls: ReadonlyArray<Encoded>;
    readonly opData?: Hex;
  }>) => Effect.Effect<Hex, AbiError>;
}
export declare const erc7821: (address: Address) => Erc7821;
export declare const metaMask: Known;
export declare const calibur: Known;
export declare const batching: (delegate: Delegate) => <L extends Layer.Layer<Signer | Sender | Authorizer, any, any>>(signer: L) => Layer.Layer<Signer | Sender | Authorizer | Extract<Layer.Success<L>, Digests>, Layer.Error<L>, Layer.Services<L>>;
export { DelegationSkipped as Skipped };

// @ethect/core/Deploy
type Failures<Definitions> = InstanceType<Extract<Errors<Definitions>[keyof Errors<Definitions>], Any>>;
type Made<Item, E> = [Item] extends [never] ? Deploy<[], E> : FunctionOf<Item & {
  readonly name: "constructor";
}, E> extends Fn<any, infer Args, any, any, infer M, infer F> ? Deploy<Args, E, M extends "payable" ? "payable" : "nonpayable", F> : never;
type Loose = Deploy<ReadonlyArray<unknown>, InstanceType<Any>, "payable">;
export type FromJson<Json extends ReadonlyArray<unknown>> = number extends Json["length"] ? Loose : Made<Extract<Json[number], {
  readonly type: "constructor";
}>, Failures<FromJson$1<Json>>>;
export type Parsed<Signatures extends ReadonlyArray<string>> = string extends Signatures[number] ? Loose : Made<ConstructorIn<Signatures>, Failures<ParseAll<Signatures>>>;
export declare const fromJson: <const Json extends ReadonlyArray<unknown>>(abi: Json, bytecode: string) => FromJson<Json>;
export declare const parse: <const Signatures extends ReadonlyArray<string>>(signatures: CheckedWithConstructor<Signatures> extends Signatures ? Signatures : CheckedWithConstructor<Signatures>, bytecode: string) => Parsed<Signatures>;
type Make<Names extends ReadonlyArray<unknown>> =
<const Inputs extends ReadonlyArray<Type<any, any>> = readonly [], const Errors extends ReadonlyArray<Any> = readonly [], const Payable extends boolean = false>(bytecode: string, ...constructor: Defined<Names, Inputs, {
  readonly inputs?: Inputs & Matching<Values<Inputs>, Names>;
  readonly errors?: Errors;
  readonly payable?: Payable;
}>) => Deploy<Named<Values<Inputs>, Names>, InstanceType<Errors[number]>, Payable extends true ? "payable" : "nonpayable", ErrorOf<Inputs>>;
interface Maker extends Make<Unnamed> {
  <Names extends ReadonlyArray<unknown> = Unnamed>(): Make<Names>;
}
export declare const make: Maker;
export declare const initCode: <F>(deployment: Creation<any, any, F>) => Effect.Effect<Hex, AbiError | F>;
export { AlreadyDeployed, type Deploy, type Deterministic, NotDeployed, address, deployed, deterministic, factory, find };

// @ethect/core/ens
export * as Ens from "./ens/Ens.mjs";

// @ethect/core/ens/Ens
declare const Ens_base: Context.ServiceClass<Ens, "@ethect/core/Ens", Made>;
export declare class Ens extends Ens_base {}
export interface Account {
  readonly address: Address;
  readonly name?: string;
}
export declare const lookup: (typed: string, options?: {
  readonly chainId?: number;
}) => Effect.Effect<Option.Option<Account>, EnsError | Error, Ens>;
export declare const address: {
  (name: string, options: {
    readonly coinType: bigint;
    readonly chainId?: never;
  }): Effect.Effect<Option.Option<Hex>, EnsError | Error, Ens>;
  (name: string, options?: {
    readonly chainId?: number;
    readonly coinType?: never;
  }): Effect.Effect<Option.Option<Address>, EnsError | Error, Ens>;
};
export declare const name: (address: Address, options?: {
  readonly chainId?: number;
}) => Effect.Effect<Option.Option<string>, EnsError | Error, Ens>;
export declare const text: (name: string, key: string) => Effect.Effect<Option.Option<string>, EnsError | Error, Ens>;
export declare const avatar: (name: string) => Effect.Effect<Option.Option<string>, EnsError | Error, Ens>;
export declare const resolver: (name: string) => Effect.Effect<Option.Option<Resolver>, EnsError | Error, Ens>;
export declare const records: (name: string) => Effect.Effect<Records, EnsError | Error, Ens>;
export declare const canWrite: (name: string, account: Address) => Effect.Effect<boolean, EnsError | Error, Ens>;
export declare const normalize: (name: string) => Effect.Effect<string, EnsError>;
export declare const namehash: (name: string) => Effect.Effect<Hex, EnsError>;
export declare const layer: (options?: {
  readonly resolver?: Address;
  readonly gateways?: {
    readonly ipfs?: string;
    readonly arweave?: string;
  };
  readonly hosts?: ReadonlyArray<string>;
}) => Layer.Layer<Ens, never, Transport | HttpClient.HttpClient | Reader>;
export { type Changes, EACUnauthorizedAccountRoles, EnsError as Error, type Records, type Resolver };

// @ethect/core/erc4337
export { Bundler_d_exports as Bundler, EntryPoint_d_exports as EntryPoint, Passkey_d_exports as Passkey, Paymaster_d_exports as Paymaster, SmartAccount_d_exports as SmartAccount, UserOperation_d_exports as UserOperation };

// @ethect/core/erc4337/Bundler
export type Fees = Effect.Effect<Fees$1, Error, Bundler | Transport>;
export interface Options {
  readonly fees?: Fees;
}
export declare const layer: <R>(chain: Connected<R>, options?: Options) => Layer.Layer<Bundler, TransportUnknownChain, R>;
export { Bundler, ask, nodeFees, pimlicoFees, rundlerFees };

// @ethect/core/erc4337/EntryPoint
export type Version = "0.6" | "0.7" | "0.8" | "0.9";
export interface EntryPoint {
  readonly version: Version;
  readonly address: Address;
}
export declare const v06: EntryPoint;
export declare const v07: EntryPoint;
export declare const v08: EntryPoint;
export declare const v09: EntryPoint;
declare const FailedOp: Class<"FailedOp", {
  readonly opIndex: bigint;
  readonly reason: string;
}>;
declare const FailedOpWithRevert: Class<"FailedOpWithRevert", {
  readonly inner: `0x${string}`;
  readonly opIndex: bigint;
  readonly reason: string;
}>;
export declare const Contract: At<{
  readonly getNonce: Fn<"getNonce", [sender: Address, key: bigint], bigint, Instance<"FailedOp", {
    readonly opIndex: bigint;
    readonly reason: string;
  }> | Instance<"FailedOpWithRevert", {
    readonly inner: `0x${string}`;
    readonly opIndex: bigint;
    readonly reason: string;
  }>, "view", never>;
  readonly balanceOf: Fn<"balanceOf", [account: Address], bigint, Instance<"FailedOp", {
    readonly opIndex: bigint;
    readonly reason: string;
  }> | Instance<"FailedOpWithRevert", {
    readonly inner: `0x${string}`;
    readonly opIndex: bigint;
    readonly reason: string;
  }>, "view", never>;
  readonly depositTo: Fn<"depositTo", [account: Address], void, Instance<"FailedOp", {
    readonly opIndex: bigint;
    readonly reason: string;
  }> | Instance<"FailedOpWithRevert", {
    readonly inner: `0x${string}`;
    readonly opIndex: bigint;
    readonly reason: string;
  }>, "payable", never>;
  readonly withdrawTo: Fn<"withdrawTo", [withdrawAddress: Address, withdrawAmount: bigint], void, Instance<"FailedOp", {
    readonly opIndex: bigint;
    readonly reason: string;
  }> | Instance<"FailedOpWithRevert", {
    readonly inner: `0x${string}`;
    readonly opIndex: bigint;
    readonly reason: string;
  }>, "nonpayable", never>;
  readonly UserOperationEvent: (new (value: {
    readonly userOpHash: `0x${string}`;
    readonly sender: Address;
    readonly paymaster: Address;
    readonly nonce: bigint;
    readonly success: boolean;
    readonly actualGasCost: bigint;
    readonly actualGasUsed: bigint;
  } & Emitted) => {
    readonly userOpHash: `0x${string}`;
    readonly sender: Address;
    readonly paymaster: Address;
    readonly nonce: bigint;
    readonly success: boolean;
    readonly actualGasCost: bigint;
    readonly actualGasUsed: bigint;
  } & Emitted & {
    readonly _tag: "UserOperationEvent";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly userOpHash: Indexed<`0x${string}`, never>;
      readonly sender: Indexed<Address, never>;
      readonly paymaster: Indexed<Address, never>;
    };
  };
  readonly UserOperationRevertReason: (new (value: {
    readonly userOpHash: `0x${string}`;
    readonly sender: Address;
    readonly nonce: bigint;
    readonly revertReason: `0x${string}`;
  } & Emitted) => {
    readonly userOpHash: `0x${string}`;
    readonly sender: Address;
    readonly nonce: bigint;
    readonly revertReason: `0x${string}`;
  } & Emitted & {
    readonly _tag: "UserOperationRevertReason";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly userOpHash: Indexed<`0x${string}`, never>;
      readonly sender: Indexed<Address, never>;
    };
  };
  readonly AccountDeployed: (new (value: {
    readonly userOpHash: `0x${string}`;
    readonly sender: Address;
    readonly factory: Address;
    readonly paymaster: Address;
  } & Emitted) => {
    readonly userOpHash: `0x${string}`;
    readonly sender: Address;
    readonly factory: Address;
    readonly paymaster: Address;
  } & Emitted & {
    readonly _tag: "AccountDeployed";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly userOpHash: Indexed<`0x${string}`, never>;
      readonly sender: Indexed<Address, never>;
    };
  };
  readonly FailedOp: Class<"FailedOp", {
    readonly opIndex: bigint;
    readonly reason: string;
  }>;
  readonly FailedOpWithRevert: Class<"FailedOpWithRevert", {
    readonly inner: `0x${string}`;
    readonly opIndex: bigint;
    readonly reason: string;
  }>;
}>;
export interface HandleOptions {
  readonly entryPoint: EntryPoint;
  readonly operations: ReadonlyArray<UserOperation>;
  readonly beneficiary: Address;
}
export type Refusal = InstanceType<typeof FailedOp> | InstanceType<typeof FailedOpWithRevert>;
export declare const handleOps: (options: HandleOptions) => Write<void, Refusal, "nonpayable", AbiError>;

// @ethect/core/erc4337/Passkey
export type Credential = {
  readonly id: string;
  readonly publicKey: Hex;
  readonly rpId?: string;
};
export declare const Credential: Schema.Codec<Credential, {
  readonly id: string;
  readonly publicKey: string;
  readonly rpId?: string;
}>;
export interface CreateOptions {
  readonly name: string;
  readonly app?: string;
  readonly rpId?: string;
  readonly exclude?: ReadonlyArray<string | Pick<Credential, "id" | "rpId">>;
}
export interface PickOptions {
  readonly rpId?: string;
}
export interface Assertion {
  readonly authenticatorData: Hex;
  readonly clientDataJson: string;
  readonly r: bigint;
  readonly s: bigint;
}
export declare const create: (options: CreateOptions) => Effect.Effect<Credential, PasskeyExists | SignerRejected | SignerError, Passkey>;
export declare const pick: (options?: PickOptions) => Effect.Effect<Pick<Credential, "id" | "rpId">, SignerRejected | SignerError, Passkey>;
export { PasskeyExists as Exists, Passkey, browser };

// @ethect/core/erc4337/Paymaster
export interface Request extends On {
  readonly operation: Unsigned;
}
export interface Sponsorship {
  readonly paymaster: Address;
  readonly paymasterData: Hex;
  readonly paymasterVerificationGasLimit?: bigint;
  readonly paymasterPostOpGasLimit?: bigint;
}
export interface Stub extends Sponsorship {
  readonly isFinal?: boolean;
}
declare const Paymaster_base: Context.ServiceClass<Paymaster, "@ethect/core/erc4337/Paymaster", {
  readonly stub: (request: Request) => Effect.Effect<Stub, UserOperationRefused | AbiError | Error>;
  readonly data: (request: Request) => Effect.Effect<Sponsorship, UserOperationRefused | AbiError | Error>;
}>;
export declare class Paymaster extends Paymaster_base {}
export interface Options {
  readonly context?: {
    readonly [name: string]: Schema.Json;
  };
}
export declare const layer: <R>(chain: Connected<R>, { context }?: Options) => Layer.Layer<Paymaster, TransportUnknownChain, R>;

// @ethect/core/erc4337/SmartAccount
export interface Options {
  readonly firstNonceKey?: bigint;
}
export interface Signing extends On {
  readonly operation: Unsigned;
  readonly hash: Hash;
}
export interface SmartAccount {
  readonly address: Address;
  readonly entryPoint: EntryPoint;
  readonly deployment?: {
    readonly factory: Address;
    readonly factoryData: Hex;
  };
  readonly delegation?: {
    readonly address: Address;
    readonly authorize: (authorization: UnsignedAuthorization) => Effect.Effect<Authorization, SignerRejected | SignerError>;
  };
  readonly encodeCalls: (calls: ReadonlyArray<Execution>) => Effect.Effect<Hex, AbiError>;
  readonly stubSignature: Hex;
  readonly signUserOperation: (signing: Signing) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signMessage: (message: Hex, chainId: number) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signTypedData: (data: TypedData, chainId: number) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly nonceKey?: (lane: bigint) => bigint;
  readonly minimumGas?: Partial<Gas>;
  readonly missedGas?: Partial<Gas>;
  readonly revert?: (data: Hex) => {
    readonly call?: number;
    readonly data: Hex;
  } | undefined;
}
export { type CoinbaseOptions, type CoinbaseOwner, type Eip7702Options, type Execution, type Nested, type NestedOptions, type Simple7702Options, coinbase, coinbasePasskey, eip7702, hashNestedMessage, hashNestedTypedData, nested, signer, simple7702, simple7702Delegated, sponsored };

// @ethect/core/erc4337/UserOperation
export interface Fees {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}
export interface Gas {
  readonly callGasLimit: bigint;
  readonly verificationGasLimit: bigint;
  readonly preVerificationGas: bigint;
  readonly paymasterVerificationGasLimit?: bigint;
  readonly paymasterPostOpGasLimit?: bigint;
}
export interface Unsigned extends Fees, Gas {
  readonly sender: Address;
  readonly nonce: bigint;
  readonly factory?: Address | "0x7702";
  readonly factoryData?: Hex;
  readonly callData: Hex;
  readonly paymaster?: Address;
  readonly paymasterData?: Hex;
  readonly eip7702Auth?: Authorization;
}
export interface UserOperation extends Unsigned {
  readonly signature: Hex;
}
export interface PrepareOptions extends Maxima {
  readonly limit?: "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send" | undefined;
  readonly nonceKey?: bigint;
  readonly fees?: Fees;
  readonly gas?: Partial<Gas>;
}
export interface On {
  readonly entryPoint: EntryPoint;
  readonly chainId: number;
}
export interface Packed {
  readonly sender: Address;
  readonly nonce: bigint;
  readonly initCode: Hex;
  readonly callData: Hex;
  readonly accountGasLimits: Hex;
  readonly preVerificationGas: bigint;
  readonly gasFees: Hex;
  readonly paymasterAndData: Hex;
  readonly signature: Hex;
}
export { type Reason, UserOperationRefused as Refused, hash, logs, pack, pending, prepare, prepareSponsored, reasonOf, send, sign, typedData, unpack };

// @ethect/core/CodecError
declare const CodecError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "CodecError";
} & Readonly<A>;
export declare class CodecError extends CodecError_base<{
  readonly method: string;
  readonly on: "params" | "result";
  readonly value: unknown;
  readonly cause: Error;
}> {
  get message(): string;
}

// @ethect/core/RpcError
type Code = keyof typeof codes;
export type Reason = {
  readonly _tag: "ExecutionReverted";
  readonly data: Hex | undefined;
} | {
  readonly _tag: "RateLimited";
} | { readonly [Tag in Code]: {
  readonly _tag: Tag;
}; }[Code] | {
  readonly _tag: "Unknown";
};
export interface Http {
  readonly status: number;
  readonly retryAfter?: Duration.Duration;
}
declare const RpcError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RpcError";
} & Readonly<A>;
export declare class RpcError extends RpcError_base<{
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
  readonly reason: Reason;
  readonly http?: Http;
}> {}
export interface Encoded {
  readonly _tag: "RpcError";
  readonly code: number;
  readonly message: string;
  readonly data?: Schema.Json;
  readonly reason: {
    readonly _tag: "ExecutionReverted";
    readonly data?: string;
  } | {
    readonly _tag: Exclude<Reason["_tag"], "ExecutionReverted">;
  };
  readonly http?: {
    readonly status: number;
    readonly retryAfter?: number;
  };
}
declare const Wire: Schema.Struct<{
  readonly code: Schema.Number;
  readonly message: Schema.String;
  readonly data: Schema.optional<Schema.Unknown>;
}>;
type Wire = typeof Wire.Type;
export declare const fromWire: (error: Wire, http?: Http) => RpcError;
export { Wire };

// @ethect/core/TransportError
export type Reason = {
  readonly _tag: "Unreachable";
  readonly unsent?: true;
} | {
  readonly _tag: "HttpStatus";
  readonly status: number;
  readonly body: string;
  readonly retryAfter?: Duration.Duration;
} | {
  readonly _tag: "ConnectionLost";
} | {
  readonly _tag: "Timeout";
} | {
  readonly _tag: "WrongChain";
  readonly expected: number;
  readonly actual: number;
} | {
  readonly _tag: "Closed";
} | {
  readonly _tag: "MalformedResponse";
  readonly body: unknown;
} | {
  readonly _tag: "Unserializable";
};
declare const TransportError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TransportError";
} & Readonly<A>;
export declare class TransportError extends TransportError_base<{
  readonly reason: Reason;
  readonly message: string;
  readonly cause?: unknown;
}> {}

// @ethect/core
export * as Amount from "./primitives/Amount.mjs";
export * as Address from "./primitives/Address.mjs";
export * as Hash from "./primitives/Hash.mjs";
export * as Hex from "./primitives/Hex.mjs";
export * as Quantity from "./primitives/Quantity.mjs";
export * as Rlp from "./primitives/Rlp.mjs";
export * as Abi from "./abi/Abi.mjs";
export * as Fn from "./contract/Fn.mjs";
export * as Err from "./contract/Err.mjs";
export * as Ev from "./contract/Ev.mjs";
export * as Revert from "./contract/Revert.mjs";
export * as Contract from "./contract/Contract.mjs";
export * as Deploy from "./deploy/Deploy.mjs";
export { Erc20 } from "./standards/Erc20.mjs";
export { Erc721 } from "./standards/Erc721.mjs";
export { Erc1155 } from "./standards/Erc1155.mjs";
export { Erc6909 } from "./standards/Erc6909.mjs";
export { Erc4626 } from "./standards/Erc4626.mjs";
export * as Erc165 from "./standards/Erc165.mjs";
export * as Call from "./call/Call.mjs";
export * as Tx from "./tx/Tx.mjs";
export * as Signer from "./signer/Signer.mjs";
export * as SignOnly from "./signer/SignOnly.mjs";
export * as TypedData from "./signer/TypedData.mjs";
export * as Delegation from "./delegation/Delegation.mjs";
export * as Keystore from "./keystore/Keystore.mjs";
export * as Blob from "./blob/Blob.mjs";
export * as Signature from "./crypto/Signature.mjs";
export * as Transaction from "./crypto/Transaction.mjs";
export * as Wallets from "./wallets/Wallets.mjs";
export * as Connection from "./wallets/Connection.mjs";
export * as Block from "./chain/Block.mjs";
export * as Chain from "./chain/Chain.mjs";
export * as Eip1193 from "./transport/Eip1193.mjs";
export * as Transport from "./transport/Transport.mjs";
export * as CodecError from "./errors/CodecError.mjs";
export * as RpcError from "./errors/RpcError.mjs";
export * as TransportError from "./errors/TransportError.mjs";
export type { _ } from "./internal/names.mjs";

// @ethect/core/Keystore
export declare const decrypt: (json: string, password: Redacted.Redacted<string>) => Effect.Effect<Redacted.Redacted<string>, KeystoreError>;
export declare const encrypt: (key: Redacted.Redacted<string>, password: Redacted.Redacted<string>) => Effect.Effect<string, KeystoreError>;
export { KeystoreError as Error };

// @ethect/core/mnemonic
export * as Mnemonic from "./mnemonic/Mnemonic.mjs";

// @ethect/core/mnemonic/Mnemonic
export interface Wordlist {
  readonly name: string;
  readonly words: string;
  readonly separator: string;
}
export type Mnemonic = Redacted.Redacted<string> & Brand.Brand<"Mnemonic">;
export interface Options {
  readonly passphrase?: Redacted.Redacted<string>;
}
export declare const generate: (wordlist: Wordlist, { words }?: {
  readonly words?: 12 | 15 | 18 | 21 | 24;
}) => Effect.Effect<Mnemonic>;
export declare const make: (phrase: Redacted.Redacted<string>, wordlist: Wordlist) => Effect.Effect<Mnemonic, MnemonicError>;
export declare const toSeed: (mnemonic: Mnemonic, { passphrase }?: Options) => Effect.Effect<Redacted.Redacted<Uint8Array>>;
export declare const path: (index: number) => string;
export declare const privateKey: (seed: Redacted.Redacted<Uint8Array>, path: string) => Effect.Effect<Redacted.Redacted<string>, MnemonicError>;
export declare const xprv: (seed: Redacted.Redacted<Uint8Array>, path: string) => Effect.Effect<Redacted.Redacted<string>, MnemonicError>;
export declare const xpub: (xprv: Redacted.Redacted<string>) => Effect.Effect<string, MnemonicError>;
export declare const address: (xpub: string, index: number) => Effect.Effect<Address, MnemonicError>;
export declare const xpubAt: (xpub: string, path: string) => Effect.Effect<string, MnemonicError>;
export declare const privateKeyAt: (xprv: Redacted.Redacted<string>, path: string) => Effect.Effect<Redacted.Redacted<string>, MnemonicError>;
export declare const signer: (mnemonic: Mnemonic, { paths, nonces, ...options }?: Options & LocalOptions & {
  readonly paths?: ReadonlyArray<string>;
}) => Layer.Layer<Layer.Success<ReturnType<typeof privateKey$1>>, MnemonicError>;
export { MnemonicError as Error };

// @ethect/core/mnemonic/czech
export declare const czech: Wordlist;

// @ethect/core/mnemonic/english
export declare const english: Wordlist;

// @ethect/core/mnemonic/french
export declare const french: Wordlist;

// @ethect/core/mnemonic/italian
export declare const italian: Wordlist;

// @ethect/core/mnemonic/japanese
export declare const japanese: Wordlist;

// @ethect/core/mnemonic/korean
export declare const korean: Wordlist;

// @ethect/core/mnemonic/portuguese
export declare const portuguese: Wordlist;

// @ethect/core/mnemonic/simplifiedChinese
export declare const simplifiedChinese: Wordlist;

// @ethect/core/mnemonic/spanish
export declare const spanish: Wordlist;

// @ethect/core/mnemonic/traditionalChinese
export declare const traditionalChinese: Wordlist;

// @ethect/core/op-stack
export * as Deposit from "./op-stack/Deposit.mjs";
export * as Withdrawal from "./op-stack/Withdrawal.mjs";
export * as Fee from "./op-stack/Fee.mjs";
export { OptimismPortal } from "./op-stack/OptimismPortal.mjs";
export { GasPriceOracle } from "./op-stack/GasPriceOracle.mjs";
export { MintableErc20 } from "./op-stack/MintableErc20.mjs";

// @ethect/core/op-stack/Deposit
export interface Ether {
  readonly to: Address;
  readonly value: bigint;
  readonly gas?: bigint;
  readonly data?: undefined;
}
export interface Message {
  readonly to: Address;
  readonly data: Hex;
  readonly gas: bigint;
  readonly value?: bigint;
}
export interface Token {
  readonly token: Address;
  readonly remoteToken: Address;
  readonly to: Address;
  readonly amount: bigint;
  readonly gas?: bigint;
  readonly data?: Hex;
}
export declare const ether: (chain: OpStack, { to, value, gas, data }: Ether | Message) => Write<void, DepositError, "payable">;
export declare const erc20: (chain: OpStack, { token, remoteToken, to, amount, gas, data }: Token) => Write<void>;
export declare const of: (chain: OpStack, from: {
  readonly logs: Receipt["logs"];
}) => Transactions;
export declare const transactions: (chain: OpStack, from: {
  readonly logs: Receipt["logs"];
}) => ReadonlyArray<Transaction>;
export declare const parse: (raw: Hex) => Effect.Effect<Transaction, TransactionError>;
export declare const describe: (chain: OpStack, from: {
  readonly logs: Receipt["logs"];
}) => ReadonlyArray<Moved>;
export declare const wait: <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly []>(deposits: Transactions, options?: WaitOptions<Errors>) => Effect.Effect<ReadonlyArray<Receipt>, Reverted<InstanceType<Errors[number]>> | DepositMissing | DepositUndelivered | TxLost | TxUnsupported | TransportUnknownChain | Error, Transport>;
export declare const retry: (undelivered: DepositUndelivered) => Effect.Effect<Retry, Error, Transport>;
export { DepositMissing as Missing, type Moved, type Retry, type Transaction, DepositUndelivered as Undelivered };

// @ethect/core/op-stack/Fee
export interface Fee {
  readonly fee: bigint;
  readonly execution: bigint;
  readonly l1: bigint;
  readonly operator: bigint;
}
export interface Estimate<out F extends ReadonlyArray<EstimatedFields> = ReadonlyArray<EstimatedFields>> extends Fee, Cost<F> {}
export declare const estimate: <const I extends Sendable | ReadonlyArray<Sendable>, const O extends EstimateOptions = {}>(calls: I, options?: Given<EstimateOptions, O>) => Effect.Effect<Estimate<I extends ReadonlyArray<any> ? ReadonlyArray<EstimatedFields> : readonly [EstimatedFields]>, Reverted<Reverts<I>> | Fails<I> | TxUnsupported | SignerError | AbiError | Error, Reader | Transport | (O extends {
  readonly from: Address;
} ? never : Sender)>;
export declare const paid: (receipt: Receipt) => Fee;

// @ethect/core/op-stack/GasPriceOracle
export declare const getL1Fee: Fn<"getL1Fee", [transaction: `0x${string}`], bigint, never, "view", never>;
export declare const getL1FeeUpperBound: Fn<"getL1FeeUpperBound", [unsignedSize: bigint], bigint, never, "view", never>;
export declare const getOperatorFee: Fn<"getOperatorFee", [gasUsed: bigint], bigint, never, "view", never>;
export declare const l1BaseFee: Fn<"l1BaseFee", readonly [], bigint, never, "view", never>;
export declare const blobBaseFee: Fn<"blobBaseFee", readonly [], bigint, never, "view", never>;
export declare const baseFeeScalar: Fn<"baseFeeScalar", readonly [], number, never, "view", never>;
export declare const blobBaseFeeScalar: Fn<"blobBaseFeeScalar", readonly [], number, never, "view", never>;
declare const definitions: {
  readonly getL1Fee: Fn<"getL1Fee", [transaction: `0x${string}`], bigint, never, "view", never>;
  readonly getL1FeeUpperBound: Fn<"getL1FeeUpperBound", [unsignedSize: bigint], bigint, never, "view", never>;
  readonly getOperatorFee: Fn<"getOperatorFee", [gasUsed: bigint], bigint, never, "view", never>;
  readonly l1BaseFee: Fn<"l1BaseFee", readonly [], bigint, never, "view", never>;
  readonly blobBaseFee: Fn<"blobBaseFee", readonly [], bigint, never, "view", never>;
  readonly baseFeeScalar: Fn<"baseFeeScalar", readonly [], number, never, "view", never>;
  readonly blobBaseFeeScalar: Fn<"blobBaseFeeScalar", readonly [], number, never, "view", never>;
};
export declare const GasPriceOracle: Bound<typeof definitions>;

// @ethect/core/op-stack/MintableErc20
export declare const remoteToken: FirstOf<readonly [Fn<"remoteToken", readonly [], Address, never, "view", never>, Fn<"l1Token", readonly [], Address, never, "view", never>]>;
export declare const bridge: FirstOf<readonly [Fn<"bridge", readonly [], Address, never, "view", never>, Fn<"l2Bridge", readonly [], Address, never, "view", never>]>;
export declare const MintableErc20: At<{
  readonly remoteToken: Fn<"remoteToken", [], Address, never, "view", never>;
  readonly bridge: Fn<"bridge", [], Address, never, "view", never>;
}>;

// @ethect/core/op-stack/OptimismPortal
declare const AlreadyFinalized_base: Class<"OptimismPortal_AlreadyFinalized", {}>;
export declare class AlreadyFinalized extends AlreadyFinalized_base {}
declare const BadTarget_base: Class<"OptimismPortal_BadTarget", {}>;
export declare class BadTarget extends BadTarget_base {}
declare const CalldataTooLarge_base: Class<"OptimismPortal_CalldataTooLarge", {}>;
export declare class CalldataTooLarge extends CalldataTooLarge_base {}
declare const CallPaused_base: Class<"OptimismPortal_CallPaused", {}>;
export declare class CallPaused extends CallPaused_base {}
declare const DelegatedTargetCallFailed_base: Class<"OptimismPortal_DelegatedTargetCallFailed", {}>;
export declare class DelegatedTargetCallFailed extends DelegatedTargetCallFailed_base {}
declare const GasLimitTooLow_base: Class<"OptimismPortal_GasLimitTooLow", {}>;
export declare class GasLimitTooLow extends GasLimitTooLow_base {}
declare const ImproperDisputeGame_base: Class<"OptimismPortal_ImproperDisputeGame", {}>;
export declare class ImproperDisputeGame extends ImproperDisputeGame_base {}
declare const InvalidDisputeGame_base: Class<"OptimismPortal_InvalidDisputeGame", {}>;
export declare class InvalidDisputeGame extends InvalidDisputeGame_base {}
declare const InvalidMerkleProof_base: Class<"OptimismPortal_InvalidMerkleProof", {}>;
export declare class InvalidMerkleProof extends InvalidMerkleProof_base {}
declare const InvalidOutputRootProof_base: Class<"OptimismPortal_InvalidOutputRootProof", {}>;
export declare class InvalidOutputRootProof extends InvalidOutputRootProof_base {}
declare const InvalidProofTimestamp_base: Class<"OptimismPortal_InvalidProofTimestamp", {}>;
export declare class InvalidProofTimestamp extends InvalidProofTimestamp_base {}
declare const InvalidRootClaim_base: Class<"OptimismPortal_InvalidRootClaim", {}>;
export declare class InvalidRootClaim extends InvalidRootClaim_base {}
declare const L1CDMCallFailed_base: Class<"OptimismPortal_L1CDMCallFailed", {}>;
export declare class L1CDMCallFailed extends L1CDMCallFailed_base {}
declare const NotAllowedOnCGTMode_base: Class<"OptimismPortal_NotAllowedOnCGTMode", {}>;
export declare class NotAllowedOnCGTMode extends NotAllowedOnCGTMode_base {}
declare const OutOfGas_base: Class<"OutOfGas", {}>;
export declare class OutOfGas extends OutOfGas_base {}
declare const ProofNotOldEnough_base: Class<"OptimismPortal_ProofNotOldEnough", {}>;
export declare class ProofNotOldEnough extends ProofNotOldEnough_base {}
declare const Unproven_base: Class<"OptimismPortal_Unproven", {}>;
export declare class Unproven extends Unproven_base {}
declare const depositErrors: readonly [typeof BadTarget, typeof CalldataTooLarge, typeof GasLimitTooLow, typeof NotAllowedOnCGTMode, typeof OutOfGas];
export type DepositError = InstanceType<(typeof depositErrors)[number]>;
declare const proveErrors: readonly [typeof BadTarget, typeof CallPaused, typeof ImproperDisputeGame, typeof InvalidDisputeGame, typeof InvalidMerkleProof, typeof InvalidOutputRootProof, typeof InvalidProofTimestamp, typeof NotAllowedOnCGTMode];
export type ProveError = InstanceType<(typeof proveErrors)[number]>;
declare const finalizeErrors: readonly [typeof AlreadyFinalized, typeof InvalidProofTimestamp, typeof InvalidRootClaim, typeof ProofNotOldEnough, typeof Unproven, typeof BadTarget, typeof CallPaused, typeof DelegatedTargetCallFailed, typeof L1CDMCallFailed, typeof NotAllowedOnCGTMode];
export type FinalizeError = InstanceType<(typeof finalizeErrors)[number]>;
export declare const depositTransaction: Fn<"depositTransaction", [to: Address, value: bigint, gasLimit: bigint, isCreation: boolean, data: `0x${string}`], void, BadTarget | CalldataTooLarge | GasLimitTooLow | NotAllowedOnCGTMode | OutOfGas, "payable", never>;
export declare const proveWithdrawalTransaction: Fn<"proveWithdrawalTransaction", [withdrawal: {
  readonly nonce: bigint;
  readonly sender: Address;
  readonly target: Address;
  readonly value: bigint;
  readonly gasLimit: bigint;
  readonly data: `0x${string}`;
}, disputeGameIndex: bigint, outputRootProof: {
  readonly version: `0x${string}`;
  readonly stateRoot: `0x${string}`;
  readonly messagePasserStorageRoot: `0x${string}`;
  readonly latestBlockhash: `0x${string}`;
}, withdrawalProof: readonly `0x${string}`[]], void, BadTarget | CallPaused | ImproperDisputeGame | InvalidDisputeGame | InvalidMerkleProof | InvalidOutputRootProof | InvalidProofTimestamp | NotAllowedOnCGTMode, "nonpayable", never>;
export declare const finalizeWithdrawalTransactionExternalProof: Fn<"finalizeWithdrawalTransactionExternalProof", [withdrawal: {
  readonly nonce: bigint;
  readonly sender: Address;
  readonly target: Address;
  readonly value: bigint;
  readonly gasLimit: bigint;
  readonly data: `0x${string}`;
}, proofSubmitter: Address], void, AlreadyFinalized | BadTarget | CallPaused | DelegatedTargetCallFailed | InvalidProofTimestamp | InvalidRootClaim | L1CDMCallFailed | NotAllowedOnCGTMode | ProofNotOldEnough | Unproven, "nonpayable", never>;
export declare const checkWithdrawal: Fn<"checkWithdrawal", [withdrawalHash: `0x${string}`, proofSubmitter: Address], void, AlreadyFinalized | InvalidProofTimestamp | InvalidRootClaim | ProofNotOldEnough | Unproven, "view", never>;
export declare const finalizedWithdrawals: Fn<"finalizedWithdrawals", [withdrawalHash: `0x${string}`], boolean, never, "view", never>;
export declare const numProofSubmitters: Fn<"numProofSubmitters", [withdrawalHash: `0x${string}`], bigint, never, "view", never>;
export declare const proofSubmitters: Fn<"proofSubmitters", [withdrawalHash: `0x${string}`, index: bigint], Address, never, "view", never>;
export declare const provenWithdrawals: Fn<"provenWithdrawals", [withdrawalHash: `0x${string}`, proofSubmitter: Address], {
  readonly disputeGameProxy: Address;
  readonly timestamp: bigint;
}, never, "view", never>;
export declare const proofMaturityDelaySeconds: Fn<"proofMaturityDelaySeconds", readonly [], bigint, never, "view", never>;
export declare const disputeGameFinalityDelaySeconds: Fn<"disputeGameFinalityDelaySeconds", readonly [], bigint, never, "view", never>;
export declare const paused: Fn<"paused", readonly [], boolean, never, "view", never>;
export declare const disputeGameFactory: Fn<"disputeGameFactory", readonly [], Address, never, "view", never>;
export declare const anchorStateRegistry: Fn<"anchorStateRegistry", readonly [], Address, never, "view", never>;
export declare const systemConfig: Fn<"systemConfig", readonly [], Address, never, "view", never>;
export declare const TransactionDeposited: (new (value: {
  readonly from: Address;
  readonly to: Address;
  readonly version: bigint;
  readonly opaqueData: `0x${string}`;
} & Emitted) => {
  readonly from: Address;
  readonly to: Address;
  readonly version: bigint;
  readonly opaqueData: `0x${string}`;
} & Emitted & {
  readonly _tag: "TransactionDeposited";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly from: Indexed<Address, never>;
    readonly to: Indexed<Address, never>;
    readonly version: Indexed<bigint, never>;
  };
};
export declare const WithdrawalProven: (new (value: {
  readonly withdrawalHash: `0x${string}`;
  readonly from: Address;
  readonly to: Address;
} & Emitted) => {
  readonly withdrawalHash: `0x${string}`;
  readonly from: Address;
  readonly to: Address;
} & Emitted & {
  readonly _tag: "WithdrawalProven";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly withdrawalHash: Indexed<`0x${string}`, never>;
    readonly from: Indexed<Address, never>;
    readonly to: Indexed<Address, never>;
  };
};
export declare const WithdrawalFinalized: (new (value: {
  readonly withdrawalHash: `0x${string}`;
  readonly success: boolean;
} & Emitted) => {
  readonly withdrawalHash: `0x${string}`;
  readonly success: boolean;
} & Emitted & {
  readonly _tag: "WithdrawalFinalized";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly withdrawalHash: Indexed<`0x${string}`, never>;
  };
};
declare const definitions: {
  readonly depositTransaction: Fn<"depositTransaction", [to: Address, value: bigint, gasLimit: bigint, isCreation: boolean, data: `0x${string}`], void, BadTarget | CalldataTooLarge | GasLimitTooLow | NotAllowedOnCGTMode | OutOfGas, "payable", never>;
  readonly proveWithdrawalTransaction: Fn<"proveWithdrawalTransaction", [withdrawal: {
    readonly nonce: bigint;
    readonly sender: Address;
    readonly target: Address;
    readonly value: bigint;
    readonly gasLimit: bigint;
    readonly data: `0x${string}`;
  }, disputeGameIndex: bigint, outputRootProof: {
    readonly version: `0x${string}`;
    readonly stateRoot: `0x${string}`;
    readonly messagePasserStorageRoot: `0x${string}`;
    readonly latestBlockhash: `0x${string}`;
  }, withdrawalProof: readonly `0x${string}`[]], void, BadTarget | CallPaused | ImproperDisputeGame | InvalidDisputeGame | InvalidMerkleProof | InvalidOutputRootProof | InvalidProofTimestamp | NotAllowedOnCGTMode, "nonpayable", never>;
  readonly finalizeWithdrawalTransactionExternalProof: Fn<"finalizeWithdrawalTransactionExternalProof", [withdrawal: {
    readonly nonce: bigint;
    readonly sender: Address;
    readonly target: Address;
    readonly value: bigint;
    readonly gasLimit: bigint;
    readonly data: `0x${string}`;
  }, proofSubmitter: Address], void, AlreadyFinalized | BadTarget | CallPaused | DelegatedTargetCallFailed | InvalidProofTimestamp | InvalidRootClaim | L1CDMCallFailed | NotAllowedOnCGTMode | ProofNotOldEnough | Unproven, "nonpayable", never>;
  readonly checkWithdrawal: Fn<"checkWithdrawal", [withdrawalHash: `0x${string}`, proofSubmitter: Address], void, AlreadyFinalized | InvalidProofTimestamp | InvalidRootClaim | ProofNotOldEnough | Unproven, "view", never>;
  readonly finalizedWithdrawals: Fn<"finalizedWithdrawals", [withdrawalHash: `0x${string}`], boolean, never, "view", never>;
  readonly numProofSubmitters: Fn<"numProofSubmitters", [withdrawalHash: `0x${string}`], bigint, never, "view", never>;
  readonly proofSubmitters: Fn<"proofSubmitters", [withdrawalHash: `0x${string}`, index: bigint], Address, never, "view", never>;
  readonly provenWithdrawals: Fn<"provenWithdrawals", [withdrawalHash: `0x${string}`, proofSubmitter: Address], {
    readonly disputeGameProxy: Address;
    readonly timestamp: bigint;
  }, never, "view", never>;
  readonly proofMaturityDelaySeconds: Fn<"proofMaturityDelaySeconds", readonly [], bigint, never, "view", never>;
  readonly disputeGameFinalityDelaySeconds: Fn<"disputeGameFinalityDelaySeconds", readonly [], bigint, never, "view", never>;
  readonly paused: Fn<"paused", readonly [], boolean, never, "view", never>;
  readonly disputeGameFactory: Fn<"disputeGameFactory", readonly [], Address, never, "view", never>;
  readonly anchorStateRegistry: Fn<"anchorStateRegistry", readonly [], Address, never, "view", never>;
  readonly systemConfig: Fn<"systemConfig", readonly [], Address, never, "view", never>;
  readonly TransactionDeposited: (new (value: {
    readonly from: Address;
    readonly to: Address;
    readonly version: bigint;
    readonly opaqueData: `0x${string}`;
  } & Emitted) => {
    readonly from: Address;
    readonly to: Address;
    readonly version: bigint;
    readonly opaqueData: `0x${string}`;
  } & Emitted & {
    readonly _tag: "TransactionDeposited";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
      readonly version: Indexed<bigint, never>;
    };
  };
  readonly WithdrawalProven: (new (value: {
    readonly withdrawalHash: `0x${string}`;
    readonly from: Address;
    readonly to: Address;
  } & Emitted) => {
    readonly withdrawalHash: `0x${string}`;
    readonly from: Address;
    readonly to: Address;
  } & Emitted & {
    readonly _tag: "WithdrawalProven";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly withdrawalHash: Indexed<`0x${string}`, never>;
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
    };
  };
  readonly WithdrawalFinalized: (new (value: {
    readonly withdrawalHash: `0x${string}`;
    readonly success: boolean;
  } & Emitted) => {
    readonly withdrawalHash: `0x${string}`;
    readonly success: boolean;
  } & Emitted & {
    readonly _tag: "WithdrawalFinalized";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly withdrawalHash: Indexed<`0x${string}`, never>;
    };
  };
};
export declare const OptimismPortal: At<typeof definitions>;

// @ethect/core/op-stack/Withdrawal
export interface Withdrawal {
  readonly chainId: number;
  readonly sourceId: number;
  readonly portal: Address;
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly timestamp: bigint;
  readonly nonce: bigint;
  readonly sender: Address;
  readonly target: Address;
  readonly value: bigint;
  readonly gasLimit: bigint;
  readonly data: Hex;
  readonly hash: Hash;
}
export interface Game {
  readonly index: bigint;
  readonly address: Address;
  readonly type: number;
  readonly root: Hash;
  readonly at: {
    readonly _tag: "Block";
    readonly number: bigint;
  } | {
    readonly _tag: "Timestamp";
    readonly timestamp: bigint;
  };
  readonly finalizableAt?: DateTime.Utc;
}
export interface Proof {
  readonly submitter: Address;
  readonly game: Address;
  readonly provenAt: DateTime.Utc;
}
export interface Undelivered {
  readonly messageHash: Hash;
  readonly messenger: Address;
  readonly data: Hex;
  readonly gas: bigint;
}
export interface Delays {
  readonly afterProof?: Duration.Duration;
}
export type Status = Status.WaitingToProve | Status.ReadyToProve | Status.ChallengePeriod | Status.ReadyToFinalize | Status.Paused | Status.Finalized;
export declare namespace Status {
  interface Read {
    readonly readAt: DateTime.Utc;
  }
  interface WaitingToProve extends Read {
    readonly _tag: "WaitingToProve";
    readonly until?: DateTime.Utc;
    readonly refused?: Proof;
  }
  interface ReadyToProve extends Read {
    readonly _tag: "ReadyToProve";
    readonly games: readonly [Game, ...Array<Game>];
    readonly refused?: Proof;
  }
  interface ChallengePeriod extends Read {
    readonly _tag: "ChallengePeriod";
    readonly proof: Proof;
    readonly until?: DateTime.Utc;
    readonly resolved: boolean;
  }
  interface ReadyToFinalize extends Read {
    readonly _tag: "ReadyToFinalize";
    readonly proof: Proof;
  }
  interface Paused extends Read {
    readonly _tag: "Paused";
  }
  interface Finalized extends Read {
    readonly _tag: "Finalized";
    readonly undelivered?: Undelivered;
  }
}
export declare const MessagePassed: (new (value: {
  readonly nonce: bigint;
  readonly sender: Address;
  readonly target: Address;
  readonly value: bigint;
  readonly gasLimit: bigint;
  readonly data: `0x${string}`;
  readonly withdrawalHash: `0x${string}`;
} & Emitted) => {
  readonly nonce: bigint;
  readonly sender: Address;
  readonly target: Address;
  readonly value: bigint;
  readonly gasLimit: bigint;
  readonly data: `0x${string}`;
  readonly withdrawalHash: `0x${string}`;
} & Emitted & {
  readonly _tag: "MessagePassed";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly nonce: Indexed<bigint, never>;
    readonly sender: Indexed<Address, never>;
    readonly target: Indexed<Address, never>;
  };
};
export declare const ether: ({ to, value, data, gas }: {
  readonly to: Address;
  readonly value: bigint;
  readonly data?: Hex;
  readonly gas?: bigint;
}) => Write<void, never, "payable">;
export declare const erc20: ({ token, to, amount, gas }: {
  readonly token: Address;
  readonly to: Address;
  readonly amount: bigint;
  readonly gas?: bigint;
}) => Write<void, never, "payable">;
export declare const of: (chain: OpStack, from: {
  readonly logs: Receipt["logs"];
}) => Effect.Effect<ReadonlyArray<Withdrawal>, TransportUnknownChain | Error$1, Transport>;
export declare const delays: (chain: OpStack) => Effect.Effect<Delays, WithdrawalUnsupported | TransportUnknownChain | Error, Reader | Transport>;
export declare const describe: (withdrawal: Withdrawal) => Moved;
export declare const status: (withdrawal: Withdrawal, options?: {
  readonly submitter?: Address;
}) => Effect.Effect<Status, WithdrawalUnsupported | TransportUnknownChain | Error, Reader | Transport>;
export declare const changes: (withdrawal: Withdrawal, { interval, ...options }?: {
  readonly interval?: Duration.Input;
  readonly submitter?: Address;
}) => Stream.Stream<Status, WithdrawalUnsupported | TransportUnknownChain | Error, Reader | Transport>;
export declare const prove: (withdrawal: Withdrawal, games: readonly [Game, ...Array<Game>]) => Effect.Effect<Write<void, ProveError>, WithdrawalNoGame | WithdrawalUndone | ProofInvalid | TransportUnknownChain | Error$1, Transport>;
export declare const finalize: (withdrawal: Withdrawal, { submitter }: Pick<Proof, "submitter">) => Write<void, FinalizeError>;
export declare const retry: ({ messenger, data, gas }: Undelivered) => Retry;
export interface schema extends Schema.Codec<Withdrawal, schema.Encoded> {}
export declare namespace schema {
  type Encoded = { readonly [Key in keyof Withdrawal]: Withdrawal[Key] extends number ? number : string; };
}
export declare const schema: schema;
export declare const toJson: (withdrawal: Withdrawal) => string;
export declare const fromJson: (chain: OpStack, stored: string | null | undefined) => Effect.Effect<Option.Option<Withdrawal>, WithdrawalUnsupported>;
export { type Moved, WithdrawalNoGame as NoGame, ProofInvalid, type Retry, WithdrawalUndone as Undone, WithdrawalUnsupported as Unsupported };

// @ethect/core/Address
export type Address = Hex & Brand.Brand<"Address">;
export type ChecksumAddress = Hex & Brand.Brand<"ChecksumAddress">;
declare const AddressError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "AddressError";
} & Readonly<A>;
declare class AddressError extends AddressError_base<{
  readonly reason: {
    readonly _tag: "Length";
  } | {
    readonly _tag: "Characters";
  } | {
    readonly _tag: "Checksum";
  } | {
    readonly _tag: "Nonce";
  };
  readonly value: string;
  readonly message: string;
}> {}
export declare const isAddress: (u: unknown) => u is Hex;
export declare const makeResult: (value: string) => Result.Result<Address, AddressError>;
export declare const make: (value: string) => Effect.Effect<Address, AddressError>;
export declare const makeUnsafe: (value: string) => Address;
export declare const checksum: (address: Address) => ChecksumAddress;
export declare const equals: (self: Address, that: Address) => boolean;
export declare const zero: Address;
export declare const ether: Address;
export declare const fromCreate: ({ from, nonce }: {
  readonly from: Address;
  readonly nonce: number;
}) => Effect.Effect<Address, AddressError>;
export declare const fromPublicKey: (publicKey: Hex) => Effect.Effect<Address, HexError>;
export declare const fromCreate2: ({ from, salt, initCodeHash }: {
  readonly from: Address;
  readonly salt: Hex;
  readonly initCodeHash: Hash;
}) => Effect.Effect<Address, AddressError | HexError>;
export interface wireSchema extends Schema.decodeTo<Schema.brand<Schema.refine<Hex, Schema.String>, "Address">, Schema.String> {
  readonly Type: Address;
}
export declare const wireSchema: wireSchema;
export declare const schema: Schema.compose<wireSchema, Schema.refine<`0x${string}`, Schema.String>>;
export declare const checksumSchema: Schema.decodeTo<Schema.brand<Schema.refine<`0x${string}`, Schema.String>, "ChecksumAddress">, Schema.compose<wireSchema, Schema.refine<`0x${string}`, Schema.String>>, never, never>;
export { AddressError as Error };

// @ethect/core/Amount
export declare const ether: bigint;
export declare const gwei: bigint;
export declare const maxUint256: bigint;
export declare const parseResult: (text: string, decimals: number) => Result.Result<bigint, AmountError>;
export declare const parse: (text: string, decimals: number) => Effect.Effect<bigint, AmountError>;
export declare const parseUnsafe: (text: string, decimals: number) => bigint;
export declare const format: (units: bigint, decimals: number, options?: {
  readonly digits?: number;
}) => `${number}`;
export interface schema extends Schema.decodeTo<Schema.BigInt, Schema.String> {}
export declare const schema: (decimals: number) => schema;
export { AmountError as Error };

// @ethect/core/Hash
export type Hash = Hex;
export interface schema extends schema$1 {}
export declare const schema: schema;
export declare const isHash: (u: unknown) => u is Hash;
export declare const makeResult: (value: string) => Result.Result<Hash, HexError>;
export declare const make: (value: string) => Effect.Effect<Hash, HexError>;
export declare const makeUnsafe: (value: string) => Hash;
export declare const zero: Hash;
export declare const keccak256: (bytes: Uint8Array) => Hash;
export declare const keccak256Hex: (hex: Hex) => Effect.Effect<Hash, HexError>;
export declare const keccak256Utf8: (value: string) => Hash;
export declare const sha256: (bytes: Uint8Array) => Hash;
export declare const sha256Hex: (hex: Hex) => Effect.Effect<Hash, HexError>;

// @ethect/core/Hex
export type Hex = `0x${string}`;
declare const HexError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "HexError";
} & Readonly<A>;
declare class HexError extends HexError_base<{
  readonly reason: {
    readonly _tag: "Characters";
  } | {
    readonly _tag: "Length";
  } | {
    readonly _tag: "NotText";
  } | {
    readonly _tag: "OutOfRange";
  };
  readonly value: string;
  readonly message: string;
}> {}
export declare const isHex: (u: unknown) => u is Hex;
export declare const makeResult: (value: string) => Result.Result<Hex, HexError>;
export declare const make: (value: string) => Effect.Effect<Hex, HexError>;
export declare const makeUnsafe: (value: string) => Hex;
export declare const matching: (pattern: RegExp, expected: string) => Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>;
export interface schema extends Schema.decodeTo<Schema.refine<Hex, Schema.String>, Schema.String> {}
export declare const schema: schema;
export declare const sized: (size: number) => schema;
export declare const fromBytes: (bytes: Uint8Array) => Hex;
export declare const fromUtf8: (value: string) => Hex;
export declare const toBytesResult: (hex: string) => Result.Result<Uint8Array, HexError>;
export declare const toBytes: (hex: string) => Effect.Effect<Uint8Array, HexError>;
export declare const size: (hex: Hex) => number;
export declare const fromBigIntResult: (value: bigint, options?: {
  readonly size?: number;
  readonly signed?: false;
} | {
  readonly size: number;
  readonly signed: true;
}) => Result.Result<Hex, HexError>;
export declare const fromBigInt: (value: bigint, options?: {
  readonly size?: number;
  readonly signed?: false;
} | {
  readonly size: number;
  readonly signed: true;
}) => Effect.Effect<Hex, HexError>;
export declare const toBigIntResult: (hex: Hex, options?: {
  readonly signed?: boolean;
}) => Result.Result<bigint, HexError>;
export declare const toBigInt: (hex: Hex, options?: {
  readonly signed?: boolean;
}) => Effect.Effect<bigint, HexError>;
export declare const concat: (values: ReadonlyArray<Hex>) => Hex;
export declare const padStart: (hex: Hex, size: number) => Hex;
export declare const padEnd: (hex: Hex, size: number) => Hex;
export declare const slice: (hex: Hex, start?: number, end?: number) => Hex;
export declare const trimStart: (hex: Hex) => Hex;
export declare const trimEnd: (hex: Hex) => Hex;
export declare const toUtf8Result: (hex: Hex) => Result.Result<string, HexError>;
export declare const toUtf8: (hex: Hex) => Effect.Effect<string, HexError>;
export { HexError as Error };

// @ethect/core/Quantity
export interface schema extends Schema.decodeTo<Schema.BigInt, Schema.String> {}
export declare const schema: schema;
export interface numberSchema extends Schema.decodeTo<Schema.Number, Schema.String> {}
export declare const numberSchema: numberSchema;

// @ethect/core/Rlp
export type Item = Hex | ReadonlyArray<Item>;
export declare const encodeResult: (item: Item) => Result.Result<Hex, RlpError>;
export declare const encode: (item: Item) => Effect.Effect<Hex, RlpError>;
export declare const decodeResult: (rlp: Hex) => Result.Result<Item, RlpError>;
export declare const decode: (rlp: Hex) => Effect.Effect<Item, RlpError>;
export { RlpError as Error };

// @ethect/core/rpc
export * as Method from "./rpc/Method.mjs";
export * as Subscription from "./rpc/Subscription.mjs";
export * as Eth from "./rpc/namespaces/Eth.mjs";
export * as Net from "./rpc/namespaces/Net.mjs";
export * as Web3 from "./rpc/namespaces/Web3.mjs";
export * as Txpool from "./rpc/namespaces/Txpool.mjs";
export * as Debug from "./rpc/namespaces/Debug.mjs";
export * as Wallet from "./rpc/namespaces/Wallet.mjs";
export * as BundlerRpc from "./rpc/namespaces/BundlerRpc.mjs";
export * as PaymasterRpc from "./rpc/namespaces/PaymasterRpc.mjs";
export * as Anvil from "./rpc/namespaces/Anvil.mjs";
export * as Evm from "./rpc/namespaces/Evm.mjs";
export * as BlockId from "./rpc/shapes/BlockId.mjs";
export * as AccessList from "./rpc/shapes/chain/AccessList.mjs";
export * as Account from "./rpc/shapes/chain/Account.mjs";
export * as Authorization from "./rpc/shapes/chain/Authorization.mjs";
export * as Block from "./rpc/shapes/chain/Block.mjs";
export * as BlockAccessList from "./rpc/shapes/chain/BlockAccessList.mjs";
export * as FeeHistory from "./rpc/shapes/chain/FeeHistory.mjs";
export * as Filter from "./rpc/shapes/chain/Filter.mjs";
export * as Log from "./rpc/shapes/chain/Log.mjs";
export * as Proof from "./rpc/shapes/chain/Proof.mjs";
export * as Receipt from "./rpc/shapes/chain/Receipt.mjs";
export * as Transaction from "./rpc/shapes/chain/Transaction.mjs";
export * as Withdrawal from "./rpc/shapes/chain/Withdrawal.mjs";
export * as BlockOverride from "./rpc/shapes/execution/BlockOverride.mjs";
export * as Simulate from "./rpc/shapes/execution/Simulate.mjs";
export * as StateOverride from "./rpc/shapes/execution/StateOverride.mjs";
export * as TransactionRequest from "./rpc/shapes/execution/TransactionRequest.mjs";
export * as CallFrame from "./rpc/shapes/tracing/CallFrame.mjs";
export * as Prestate from "./rpc/shapes/tracing/Prestate.mjs";
export * as StructLog from "./rpc/shapes/tracing/StructLog.mjs";
export * as Trace from "./rpc/shapes/tracing/Trace.mjs";
export * as Capabilities from "./rpc/shapes/node/Capabilities.mjs";
export * as ChainConfig from "./rpc/shapes/node/ChainConfig.mjs";
export * as MineOptions from "./rpc/shapes/node/MineOptions.mjs";
export * as MinedBlock from "./rpc/shapes/node/MinedBlock.mjs";
export * as NodeInfo from "./rpc/shapes/node/NodeInfo.mjs";
export * as NodeMetadata from "./rpc/shapes/node/NodeMetadata.mjs";
export * as SyncStatus from "./rpc/shapes/node/SyncStatus.mjs";
export * as TransactionPool from "./rpc/shapes/node/TransactionPool.mjs";
export * as Calls from "./rpc/shapes/wallet/Calls.mjs";
export * as CallsStatus from "./rpc/shapes/wallet/CallsStatus.mjs";
export * as ExecutionPermission from "./rpc/shapes/wallet/ExecutionPermission.mjs";
export * as Permission from "./rpc/shapes/wallet/Permission.mjs";
export * as PermissionGrant from "./rpc/shapes/wallet/PermissionGrant.mjs";
export * as SubAccount from "./rpc/shapes/wallet/SubAccount.mjs";
export * as WalletAsset from "./rpc/shapes/wallet/WalletAsset.mjs";
export * as WalletCapabilities from "./rpc/shapes/wallet/WalletCapabilities.mjs";
export * as WalletChain from "./rpc/shapes/wallet/WalletChain.mjs";
export * as WatchAsset from "./rpc/shapes/wallet/WatchAsset.mjs";
export * as PaymasterData from "./rpc/shapes/bundler/PaymasterData.mjs";
export * as UserOperation from "./rpc/shapes/bundler/UserOperation.mjs";

// @ethect/core/rpc/Method
export type Overloaded<Variants extends readonly [Definition, ...Array<Definition>], Key extends keyof Variants[0]> = Overloads<Variants> & { readonly [K in Key]: Variants[0][K]; } & {
  readonly variants: Variants;
};
export interface optional<S extends Schema.Top> extends Schema.decodeTo<Schema.optionalKey<S>, Schema.optionalKey<Schema.UndefinedOr<Schema.toEncoded<S>>>> {}
export interface nullish<S extends Schema.Top> extends Schema.decodeTo<Schema.optionalKey<S>, Schema.optionalKey<Schema.NullishOr<Schema.toEncoded<S>>>> {}
export type Error = Error$1 | CodecError;
export type Args<Params extends Codec> = Params["Type"] extends ReadonlyArray<unknown> ? unknown extends Params["Type"]["length"] ? Params["Type"] : number extends Params["Type"]["length"] ? [params: Params["Type"]] : Params["Type"] : [params: Params["Type"]];
export interface Method<Name extends string, Params extends Codec, Result extends Codec, Names extends ReadonlyArray<unknown> = Unnamed> {
  (...args: Named<Args<Params>, Names>): Effect.Effect<Result["Type"], Error, Transport>;
  readonly method: Name;
  readonly params: Params;
  readonly result: Result;
}
export type Any = Method<string, any, any, any>;
export declare const make: <Names extends ReadonlyArray<unknown> = Unnamed>() => <const Name extends string, const Params extends ReadonlyArray<Codec>, Result extends Codec>(method: Name, params: Params & Ordered<Params> & Matching<Schema.Tuple<Params>["Type"], Names>, result: Result) => Method<Name, Schema.Tuple<Params>, Result, Names>;
export declare const makeByName: <Names extends ReadonlyArray<unknown> = Unnamed>() => <const Name extends string, Params extends Codec, Result extends Codec>(method: Name, params: Params & Matching<[Params["Type"]], Names>, result: Result) => Method<Name, Params, Result, Names>;
export declare const overload: <const Variants extends readonly [Any, ...Array<Any>]>(...variants: Variants) => Overloaded<Variants, "method">;

// @ethect/core/rpc/Subscription
export interface Subscription<Kind extends string, Params extends Codec, Item extends Codec, Names extends ReadonlyArray<unknown> = Unnamed> {
  (...args: Named<Params["Type"], Names>): Stream.Stream<Item["Type"], Error, Subscriptions>;
  readonly kind: Kind;
  readonly params: Params;
  readonly item: Item;
}
export type Any = Subscription<string, any, any, any>;
export declare const make: <Names extends ReadonlyArray<unknown> = Unnamed>() => <const Kind extends string, const Params extends ReadonlyArray<Codec>, Item extends Codec>(kind: Kind, params: Params & Ordered<Params> & Matching<Schema.Tuple<Params>["Type"], Names>, item: Item) => Subscription<Kind, Schema.Tuple<Params>, Item, Names>;
export declare const overload: <const Variants extends readonly [Any, ...Array<Any>]>(...variants: Variants) => Overloaded<Variants, "kind">;

// @ethect/core/rpc/Anvil
export { addBalance, autoImpersonateAccount, dealERC20, dropAllTransactions, dropTransaction, dumpState, getAutomine, getBlobByHash, getBlobsByTransactionHash, getGenesisTime, getIntervalMining, getLastBlockWallTime, getMiningPaused, impersonateAccount, impersonateSignature, increaseTime, loadState, metadata, mine, mineDetailed, nodeInfo, removeBlockTimestampInterval, removePoolTransactions, reorg, reset, revert, rollback, sendUnsignedTransaction, setAutomine, setBalance, setBlockGasLimit, setBlockTimestampInterval, setChainId, setCode, setCoinbase, setERC20Allowance, setERC20Balance, setIntervalMining, setLoggingEnabled, setMinGasPrice, setMiningPaused, setNextBlockBaseFeePerGas, setNextBlockParentBeaconBlockRoot, setNextBlockPrevRandao, setNextBlockTimestamp, setNonce, setRpcUrl, setStorageAt, setTime, snapshot, stopImpersonatingAccount };

// @ethect/core/rpc/BundlerRpc
export declare const sendUserOperation: Method<"eth_sendUserOperation", Schema.Tuple<readonly [Schema.Union<readonly [v06Schema, schema$1]>, wireSchema]>, schema, [operation: unknown, entryPoint: unknown]>;
export declare const estimateUserOperationGas: Method<"eth_estimateUserOperationGas", Schema.Tuple<readonly [Schema.Union<readonly [v06Schema, schema$1]>, wireSchema, optional<schema$2>]>, gasSchema, [operation: unknown, entryPoint: unknown, stateOverride?: unknown]>;
export declare const getUserOperationByHash: Method<"eth_getUserOperationByHash", Schema.Tuple<readonly [schema]>, Schema.NullOr<foundSchema>, [hash: unknown]>;
export declare const getUserOperationReceipt: Method<"eth_getUserOperationReceipt", Schema.Tuple<readonly [schema]>, Schema.NullOr<receiptSchema>, [hash: unknown]>;
export declare const supportedEntryPoints: Method<"eth_supportedEntryPoints", Schema.Tuple<readonly []>, Schema.$Array<wireSchema>, readonly unknown[]>;
export declare const pimlicoStatus: Method<"pimlico_getUserOperationStatus", Schema.Tuple<readonly [schema]>, Schema.Struct<{
  readonly status: Schema.Literals<readonly ["not_found", "queued", "not_submitted", "submitted", "included", "reverted", "rejected", "failed"]>;
  readonly transactionHash: Schema.NullOr<schema>;
}>, [hash: unknown]>;
export declare const pimlicoGasPrice: Method<"pimlico_getUserOperationGasPrice", Schema.Tuple<readonly []>, Schema.Struct<{
  readonly slow: feesSchema;
  readonly standard: feesSchema;
  readonly fast: feesSchema;
}>, readonly unknown[]>;
export declare const rundlerGasPrice: Method<"rundler_getUserOperationGasPrice", Schema.Tuple<readonly []>, Schema.Struct<{
  readonly suggested: feesSchema;
}>, readonly unknown[]>;
export { chainId };

// @ethect/core/rpc/Debug
export declare const getRawHeader: Method<"debug_getRawHeader", Schema.Tuple<readonly [schema]>, schema$3, [block: unknown]>;
export declare const getRawBlock: Method<"debug_getRawBlock", Schema.Tuple<readonly [schema]>, schema$3, [block: unknown]>;
export declare const getRawTransaction: Method<"debug_getRawTransaction", Schema.Tuple<readonly [schema$2]>, Schema.NullOr<schema$3>, [hash: unknown]>;
export declare const getRawTransactions: Method<"debug_getRawTransactions", Schema.Tuple<readonly [schema]>, Schema.$Array<schema$3>, [block: unknown]>;
export declare const getRawReceipts: Method<"debug_getRawReceipts", Schema.Tuple<readonly [schema]>, Schema.$Array<schema$3>, [block: unknown]>;
export declare const getRawBlockAccessList: Method<"debug_getRawBlockAccessList", Schema.Tuple<readonly [schema]>, schema$3, [block: unknown]>;
export declare const getBadBlocks: Method<"debug_getBadBlocks", Schema.Tuple<readonly []>, Schema.$Array<Schema.Struct<{
  readonly block: fullSchema;
  readonly hash: schema$2;
  readonly rlp: schema$3;
}>>, readonly unknown[]>;
type Subject = "execution" | "block";
export type Traces<Name extends string, Params extends ReadonlyArray<Codec>, Names extends ReadonlyArray<unknown>, Of extends Subject, Extra extends Tracer$1["options"] = {}, Tracers extends ReadonlyArray<Tracer$1> = typeof tracers> = { readonly [Index in keyof Tracers]: Method<Name, Schema.Tuple<readonly [...Params, optional<Schema.Struct<Tracers[Index]["options"] & Extra>>]>, Tracers[Index][Of], Names>; };
export declare const traceTransaction: Overloaded<readonly [Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  enableMemory: optional<Schema.Boolean>;
  disableStack: optional<Schema.Boolean>;
  disableStorage: optional<Schema.Boolean>;
  enableReturnData: optional<Schema.Boolean>;
  debug: optional<Schema.Boolean>;
  limit: optional<Schema.Number>;
  tracer: optional<Schema.Never>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, traceSchema, [hash: unknown, options?: unknown]>, Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"callTracer">;
  tracerConfig: optional<configSchema>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.Codec<CallFrame, Encoded, never, never>, [hash: unknown, options?: unknown]>, Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: Schema.Literal<true>;
  }>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.Struct<{
  readonly pre: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
  readonly post: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
}>, [hash: unknown, options?: unknown]>, Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: optional<Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: optional<Schema.Literal<false>>;
  }>>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.Codec<{
  readonly [x: `0x${string}`]: Account;
}, {
  readonly [x: string]: {
    readonly balance?: string | null | undefined;
    readonly nonce?: string | number | null | undefined;
    readonly code?: string | null | undefined;
    readonly codeHash?: string | null | undefined;
    readonly storage?: {
      readonly [x: string]: string;
    } | null | undefined;
  };
}, never, never>, [hash: unknown, options?: unknown]>, Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"4byteTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Record<Schema.String, Schema.Number>, [hash: unknown, options?: unknown]>, Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"noopTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Record<Schema.String, Schema.Never>, [hash: unknown, options?: unknown]>, Method<"debug_traceTransaction", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.String;
  tracerConfig: optional<Schema.Unknown>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.Unknown, [hash: unknown, options?: unknown]>], "method">;
export declare const traceCall: Overloaded<readonly [Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  enableMemory: optional<Schema.Boolean>;
  disableStack: optional<Schema.Boolean>;
  disableStorage: optional<Schema.Boolean>;
  enableReturnData: optional<Schema.Boolean>;
  debug: optional<Schema.Boolean>;
  limit: optional<Schema.Number>;
  tracer: optional<Schema.Never>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, traceSchema, [request: unknown, block?: unknown, options?: unknown]>, Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  tracer: Schema.Literal<"callTracer">;
  tracerConfig: optional<configSchema>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, Schema.Codec<CallFrame, Encoded, never, never>, [request: unknown, block?: unknown, options?: unknown]>, Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: Schema.Literal<true>;
  }>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, Schema.Struct<{
  readonly pre: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
  readonly post: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
}>, [request: unknown, block?: unknown, options?: unknown]>, Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: optional<Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: optional<Schema.Literal<false>>;
  }>>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, Schema.Codec<{
  readonly [x: `0x${string}`]: Account;
}, {
  readonly [x: string]: {
    readonly balance?: string | null | undefined;
    readonly nonce?: string | number | null | undefined;
    readonly code?: string | null | undefined;
    readonly codeHash?: string | null | undefined;
    readonly storage?: {
      readonly [x: string]: string;
    } | null | undefined;
  };
}, never, never>, [request: unknown, block?: unknown, options?: unknown]>, Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  tracer: Schema.Literal<"4byteTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, Schema.$Record<Schema.String, Schema.Number>, [request: unknown, block?: unknown, options?: unknown]>, Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  tracer: Schema.Literal<"noopTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, Schema.$Record<Schema.String, Schema.Never>, [request: unknown, block?: unknown, options?: unknown]>, Method<"debug_traceCall", Schema.Tuple<readonly [schema$5, optional<schema>, optional<Schema.Struct<{
  tracer: Schema.String;
  tracerConfig: optional<Schema.Unknown>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
} & {
  stateOverrides: optional<schema$4>;
  blockOverrides: optional<schema$1>;
  txIndex: optional<numberSchema>;
}>>]>, Schema.Unknown, [request: unknown, block?: unknown, options?: unknown]>], "method">;
export declare const traceBlockByNumber: Overloaded<readonly [Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  enableMemory: optional<Schema.Boolean>;
  disableStack: optional<Schema.Boolean>;
  disableStorage: optional<Schema.Boolean>;
  enableReturnData: optional<Schema.Boolean>;
  debug: optional<Schema.Boolean>;
  limit: optional<Schema.Number>;
  tracer: optional<Schema.Never>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: traceSchema;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  tracer: Schema.Literal<"callTracer">;
  tracerConfig: optional<configSchema>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Codec<CallFrame, Encoded, never, never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: Schema.Literal<true>;
  }>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Struct<{
    readonly pre: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
    readonly post: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
  }>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: optional<Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: optional<Schema.Literal<false>>;
  }>>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  tracer: Schema.Literal<"4byteTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.$Record<Schema.String, Schema.Number>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  tracer: Schema.Literal<"noopTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.$Record<Schema.String, Schema.Never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, optional<Schema.Struct<{
  tracer: Schema.String;
  tracerConfig: optional<Schema.Unknown>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Unknown;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>], "method">;
export declare const traceBlockByHash: Overloaded<readonly [Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  enableMemory: optional<Schema.Boolean>;
  disableStack: optional<Schema.Boolean>;
  disableStorage: optional<Schema.Boolean>;
  enableReturnData: optional<Schema.Boolean>;
  debug: optional<Schema.Boolean>;
  limit: optional<Schema.Number>;
  tracer: optional<Schema.Never>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: traceSchema;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>, Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"callTracer">;
  tracerConfig: optional<configSchema>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Codec<CallFrame, Encoded, never, never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>, Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: Schema.Literal<true>;
  }>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Struct<{
    readonly pre: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
    readonly post: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
  }>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>, Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: optional<Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: optional<Schema.Literal<false>>;
  }>>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>, Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"4byteTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.$Record<Schema.String, Schema.Number>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>, Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.Literal<"noopTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.$Record<Schema.String, Schema.Never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>, Method<"debug_traceBlockByHash", Schema.Tuple<readonly [schema$2, optional<Schema.Struct<{
  tracer: Schema.String;
  tracerConfig: optional<Schema.Unknown>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Unknown;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [blockHash: unknown, options?: unknown]>], "method">;
export declare const traceBlock: Overloaded<readonly [Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  enableMemory: optional<Schema.Boolean>;
  disableStack: optional<Schema.Boolean>;
  disableStorage: optional<Schema.Boolean>;
  enableReturnData: optional<Schema.Boolean>;
  debug: optional<Schema.Boolean>;
  limit: optional<Schema.Number>;
  tracer: optional<Schema.Never>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: traceSchema;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  tracer: Schema.Literal<"callTracer">;
  tracerConfig: optional<configSchema>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Codec<CallFrame, Encoded, never, never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: Schema.Literal<true>;
  }>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Struct<{
    readonly pre: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
    readonly post: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
  }>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  tracer: Schema.Literal<"prestateTracer">;
  tracerConfig: optional<Schema.Struct<{
    readonly disableCode: optional<Schema.Boolean>;
    readonly disableStorage: optional<Schema.Boolean>;
    readonly diffMode: optional<Schema.Literal<false>>;
  }>>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  tracer: Schema.Literal<"4byteTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.$Record<Schema.String, Schema.Number>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  tracer: Schema.Literal<"noopTracer">;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.$Record<Schema.String, Schema.Never>;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>, Method<"debug_traceBlock", Schema.Tuple<readonly [schema$3, optional<Schema.Struct<{
  tracer: Schema.String;
  tracerConfig: optional<Schema.Unknown>;
} & {
  timeout: optional<Schema.String>;
  reexec: optional<Schema.Number>;
}>>]>, Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema$2;
  readonly result: Schema.Unknown;
}>, Schema.Struct<{
  readonly txHash: schema$2;
  readonly error: Schema.String;
}>]>>, [block: unknown, options?: unknown]>], "method">;

// @ethect/core/rpc/Eth
export * from "./eth/client.mjs";
export * from "./eth/blocks.mjs";
export * from "./eth/transactions.mjs";
export * from "./eth/state.mjs";
export * from "./eth/execution.mjs";
export * from "./eth/fees.mjs";
export * from "./eth/filters.mjs";
export * from "./eth/sending.mjs";
export * as subscribe from "./eth/subscribe.mjs";

// @ethect/core/rpc/Evm
export declare const mine: Method<"evm_mine", Schema.Tuple<readonly [optional<schema$3>]>, Schema.String, [options?: unknown]>;
export declare const mineDetailed: Method<"evm_mine_detailed", Schema.Tuple<readonly [optional<schema$3>]>, Schema.$Array<schema>, [options?: unknown]>;
export declare const setAutomine: Method<"evm_setAutomine", Schema.Tuple<readonly [Schema.Boolean]>, Schema.Null, [enabled: unknown]>;
export declare const setIntervalMining: Method<"evm_setIntervalMining", Schema.Tuple<readonly [numberSchema]>, Schema.Null, [seconds: unknown]>;
export declare const setAccountNonce: Method<"evm_setAccountNonce", Schema.Tuple<readonly [wireSchema, numberSchema]>, Schema.Null, [address: unknown, nonce: unknown]>;
export declare const setBlockGasLimit: Method<"evm_setBlockGasLimit", Schema.Tuple<readonly [schema$1]>, Schema.Boolean, [gasLimit: unknown]>;
export declare const increaseTime: Method<"evm_increaseTime", Schema.Tuple<readonly [numberSchema]>, Schema.Number, [seconds: unknown]>;
export declare const setTime: Method<"evm_setTime", Schema.Tuple<readonly [schema$1]>, Schema.Number, [timestamp: unknown]>;
export declare const setNextBlockTimestamp: Method<"evm_setNextBlockTimestamp", Schema.Tuple<readonly [schema$1]>, Schema.Null, [timestamp: unknown]>;
export declare const snapshot: Method<"evm_snapshot", Schema.Tuple<readonly []>, schema$2, readonly unknown[]>;
export declare const revert: Method<"evm_revert", Schema.Tuple<readonly [schema$2]>, Schema.Boolean, [id: unknown]>;

// @ethect/core/rpc/Net
export declare const version: Method<"net_version", Schema.Tuple<readonly []>, Schema.FiniteFromString, readonly unknown[]>;
export declare const listening: Method<"net_listening", Schema.Tuple<readonly []>, Schema.Boolean, readonly unknown[]>;
export declare const peerCount: Method<"net_peerCount", Schema.Tuple<readonly []>, Schema.Union<readonly [numberSchema, Schema.Number]>, readonly unknown[]>;

// @ethect/core/rpc/PaymasterRpc
export declare const getPaymasterStubData: Method<"pm_getPaymasterStubData", Schema.Tuple<readonly [Schema.Union<readonly [Schema.Struct<{
  readonly sender: wireSchema;
  readonly nonce: schema$2;
  readonly callData: schema;
  readonly callGasLimit: schema$2;
  readonly verificationGasLimit: schema$2;
  readonly preVerificationGas: schema$2;
  readonly maxFeePerGas: schema$2;
  readonly maxPriorityFeePerGas: schema$2;
  readonly eip7702Auth: nullish<schema$1>;
  readonly initCode: schema;
  readonly paymasterAndData: schema;
}>, Schema.Struct<{
  readonly sender: wireSchema;
  readonly nonce: schema$2;
  readonly callData: schema;
  readonly callGasLimit: schema$2;
  readonly verificationGasLimit: schema$2;
  readonly preVerificationGas: schema$2;
  readonly maxFeePerGas: schema$2;
  readonly maxPriorityFeePerGas: schema$2;
  readonly eip7702Auth: nullish<schema$1>;
  readonly factory: nullish<Schema.decodeTo<Schema.Union<readonly [wireSchema, Schema.Literal<"0x7702">]>, Schema.String, never, never>>;
  readonly factoryData: nullish<schema>;
  readonly paymaster: nullish<wireSchema>;
  readonly paymasterVerificationGasLimit: nullish<schema$2>;
  readonly paymasterPostOpGasLimit: nullish<schema$2>;
  readonly paymasterData: nullish<schema>;
}>]>, wireSchema, numberSchema, Schema.$Record<Schema.String, Schema.Codec<Schema.Json, Schema.Json, never, never>>]>, stubSchema, [operation: unknown, entryPoint: unknown, chainId: unknown, context: unknown]>;
export declare const getPaymasterData: Method<"pm_getPaymasterData", Schema.Tuple<readonly [Schema.Union<readonly [Schema.Struct<{
  readonly sender: wireSchema;
  readonly nonce: schema$2;
  readonly callData: schema;
  readonly callGasLimit: schema$2;
  readonly verificationGasLimit: schema$2;
  readonly preVerificationGas: schema$2;
  readonly maxFeePerGas: schema$2;
  readonly maxPriorityFeePerGas: schema$2;
  readonly eip7702Auth: nullish<schema$1>;
  readonly initCode: schema;
  readonly paymasterAndData: schema;
}>, Schema.Struct<{
  readonly sender: wireSchema;
  readonly nonce: schema$2;
  readonly callData: schema;
  readonly callGasLimit: schema$2;
  readonly verificationGasLimit: schema$2;
  readonly preVerificationGas: schema$2;
  readonly maxFeePerGas: schema$2;
  readonly maxPriorityFeePerGas: schema$2;
  readonly eip7702Auth: nullish<schema$1>;
  readonly factory: nullish<Schema.decodeTo<Schema.Union<readonly [wireSchema, Schema.Literal<"0x7702">]>, Schema.String, never, never>>;
  readonly factoryData: nullish<schema>;
  readonly paymaster: nullish<wireSchema>;
  readonly paymasterVerificationGasLimit: nullish<schema$2>;
  readonly paymasterPostOpGasLimit: nullish<schema$2>;
  readonly paymasterData: nullish<schema>;
}>]>, wireSchema, numberSchema, Schema.$Record<Schema.String, Schema.Codec<Schema.Json, Schema.Json, never, never>>]>, schema$3, [operation: unknown, entryPoint: unknown, chainId: unknown, context: unknown]>;

// @ethect/core/rpc/Txpool
export declare const status: Method<"txpool_status", import("effect/Schema").Tuple<readonly []>, import("effect/Schema").Struct<{
  readonly pending: import("effect/Schema").Union<readonly [numberSchema, import("effect/Schema").Number]>;
  readonly queued: import("effect/Schema").Union<readonly [numberSchema, import("effect/Schema").Number]>;
}>, readonly unknown[]>;
export declare const content: Method<"txpool_content", import("effect/Schema").Tuple<readonly []>, import("effect/Schema").Struct<{
  readonly pending: import("effect/Schema").Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: Transaction;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
        readonly type: "0x0";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly gasPrice: string;
        readonly type: "0x1";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: "0x2";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
        readonly type: "0x3";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
        readonly type: "0x4";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly type?: string;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly type: string;
        readonly gasPrice: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly v?: string | null | undefined;
        readonly to?: string | null | undefined;
        readonly nonce?: string | null | undefined;
        readonly gas?: string | null | undefined;
        readonly value?: string | null | undefined;
        readonly input?: string | null | undefined;
        readonly r?: string | null | undefined;
        readonly s?: string | null | undefined;
        readonly type: string;
      };
    };
  }, never, never>;
  readonly queued: import("effect/Schema").Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: Transaction;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
        readonly type: "0x0";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly gasPrice: string;
        readonly type: "0x1";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: "0x2";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
        readonly type: "0x3";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
        readonly type: "0x4";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly type?: string;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly type: string;
        readonly gasPrice: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly v?: string | null | undefined;
        readonly to?: string | null | undefined;
        readonly nonce?: string | null | undefined;
        readonly gas?: string | null | undefined;
        readonly value?: string | null | undefined;
        readonly input?: string | null | undefined;
        readonly r?: string | null | undefined;
        readonly s?: string | null | undefined;
        readonly type: string;
      };
    };
  }, never, never>;
}>, readonly unknown[]>;
export declare const contentFrom: Method<"txpool_contentFrom", import("effect/Schema").Tuple<readonly [wireSchema]>, import("effect/Schema").Struct<{
  readonly pending: import("effect/Schema").$Record<import("effect/Schema").String, schema>;
  readonly queued: import("effect/Schema").$Record<import("effect/Schema").String, schema>;
}>, [address: unknown]>;
export declare const inspect: Method<"txpool_inspect", import("effect/Schema").Tuple<readonly []>, import("effect/Schema").Struct<{
  readonly pending: import("effect/Schema").Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: string;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: string;
    };
  }, never, never>;
  readonly queued: import("effect/Schema").Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: string;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: string;
    };
  }, never, never>;
}>, readonly unknown[]>;

// @ethect/core/rpc/Wallet
export declare const requestAccounts: Method<"eth_requestAccounts", Schema.Tuple<readonly []>, Schema.$Array<wireSchema>, readonly unknown[]>;
export declare const connect: Method<"wallet_connect", Schema.Tuple<readonly [Schema.Struct<{
  readonly version: Schema.String;
  readonly capabilities: optional<Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>>;
}>]>, Schema.Struct<{
  readonly accounts: Schema.$Array<Schema.Struct<{
    readonly address: wireSchema;
    readonly capabilities: optional<Schema.$Record<Schema.String, Schema.Unknown>>;
  }>>;
}>, [request: unknown]>;
export declare const disconnect: Method<"wallet_disconnect", Schema.Tuple<readonly []>, Schema.Void, readonly unknown[]>;
export declare const addSubAccount: Method<"wallet_addSubAccount", Schema.Tuple<readonly [Schema.Struct<{
  readonly version: Schema.String;
  readonly account: Schema.Union<readonly [Schema.Struct<{
    readonly type: Schema.Literal<"create">;
    readonly keys: optional<Schema.$Array<keySchema>>;
  }>, Schema.Struct<{
    readonly type: Schema.Literal<"deployed">;
    readonly address: wireSchema;
    readonly chainId: optional<numberSchema>;
  }>, Schema.Struct<{
    readonly type: Schema.Literal<"undeployed">;
    readonly address: wireSchema;
    readonly chainId: optional<numberSchema>;
    readonly factory: wireSchema;
    readonly factoryData: schema$4;
  }>]>;
}>]>, schema$7, [request: unknown]>;
export declare const getPermissions: Method<"wallet_getPermissions", Schema.Tuple<readonly []>, Schema.$Array<schema$5>, readonly unknown[]>;
export declare const requestPermissions: Method<"wallet_requestPermissions", Schema.Tuple<readonly [Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>]>, Schema.$Array<schema$5>, [permissions: unknown]>;
export declare const revokePermissions: Method<"wallet_revokePermissions", Schema.Tuple<readonly [Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>]>, Schema.Void, [permissions: unknown]>;
export declare const requestExecutionPermissions: Method<"wallet_requestExecutionPermissions", Schema.$Array<requestSchema>, Schema.$Array<schema$2>, [requests: unknown]>;
export declare const getGrantedExecutionPermissions: Method<"wallet_getGrantedExecutionPermissions", Schema.Tuple<readonly []>, Schema.$Array<schema$2>, readonly unknown[]>;
export declare const getSupportedExecutionPermissions: Method<"wallet_getSupportedExecutionPermissions", Schema.Tuple<readonly []>, Schema.$Record<Schema.String, Schema.Struct<{
  readonly chainIds: Schema.$Array<numberSchema>;
  readonly ruleTypes: Schema.$Array<Schema.String>;
}>>, readonly unknown[]>;
export declare const revokeExecutionPermission: Method<"wallet_revokeExecutionPermission", Schema.Struct<{
  readonly permissionContext: schema$4;
}>, Schema.Void, [permission: unknown]>;
export declare const grantPermissions: Method<"wallet_grantPermissions", Schema.Tuple<readonly [payloadSchema]>, schema$6, [request: unknown]>;
export declare const switchEthereumChain: Method<"wallet_switchEthereumChain", Schema.Tuple<readonly [Schema.Struct<{
  readonly chainId: numberSchema;
}>]>, Schema.Void, [chain: unknown]>;
export declare const addEthereumChain: Method<"wallet_addEthereumChain", Schema.Tuple<readonly [schema$9]>, Schema.Void, [chain: unknown]>;
export declare const watchAsset: Method<"wallet_watchAsset", schema$10, Schema.Boolean, [asset: unknown]>;
export declare const getAssets: Method<"wallet_getAssets", Schema.Tuple<readonly [filterSchema]>, Schema.Codec<{
  readonly [x: number]: readonly WalletAsset[];
}, {
  readonly [x: string]: readonly {
    readonly address: string;
    readonly balance: string;
    readonly type: string;
    readonly metadata?: unknown;
  }[];
}, never, never>, [filter: unknown]>;
export declare const personalSign: Method<"personal_sign", Schema.Tuple<readonly [schema$4, wireSchema]>, schema$4, [message: unknown, address: unknown]>;
export declare const walletSendTransaction: Method<"wallet_sendTransaction", Schema.Tuple<readonly [schema$8]>, schema$3, [request: unknown]>;
export declare const sendCalls: Method<"wallet_sendCalls", Schema.Tuple<readonly [schema]>, Schema.Union<readonly [Schema.Struct<{
  readonly id: Schema.String;
  readonly capabilities: Schema.optionalKey<Schema.middlewareDecoding<Schema.decodeTo<Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>, Schema.$Record<Schema.String, Schema.Unknown>, never, never>, never>>;
}>, Schema.decodeTo<Schema.Struct<{
  readonly id: Schema.String;
  readonly capabilities: Schema.optionalKey<Schema.middlewareDecoding<Schema.decodeTo<Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>, Schema.$Record<Schema.String, Schema.Unknown>, never, never>, never>>;
}>, Schema.String, never, never>]>, [calls: unknown]>;
export declare const getCallsStatus: Method<"wallet_getCallsStatus", Schema.Tuple<readonly [Schema.String]>, schema$1, [id: unknown]>;
export declare const showCallsStatus: Method<"wallet_showCallsStatus", Schema.Tuple<readonly [Schema.String]>, Schema.Void, [id: unknown]>;
export declare const getCapabilities: Method<"wallet_getCapabilities", Schema.Tuple<readonly [wireSchema, optional<Schema.$Array<numberSchema>>]>, Schema.Codec<{
  readonly [x: number]: {
    readonly [x: string]: {
      readonly [x: string]: unknown;
    };
  };
}, {
  readonly [x: string]: {
    readonly [x: string]: {
      readonly [x: string]: unknown;
    };
  };
}, never, never>, [address: unknown, chainIds?: unknown]>;
export { accounts, chainId, estimateGas, fillTransaction, sendRawTransaction, sendRawTransactionSync, sendTransaction, sign, signTransaction, signTypedDataV4, syncing };

// @ethect/core/rpc/Web3
export declare const clientVersion: Method<"web3_clientVersion", Schema.Tuple<readonly []>, Schema.String, readonly unknown[]>;
export declare const sha3: Method<"web3_sha3", Schema.Tuple<readonly [schema$1]>, schema, [data: unknown]>;

// @ethect/core/rpc/BlockId
export declare const tagSchema: Schema.Literals<readonly ["latest", "earliest", "pending", "safe", "finalized"]>;
export type Tag = typeof tagSchema.Type;
declare const numberOrTag: readonly [schema$2, Schema.Literals<readonly ["latest", "earliest", "pending", "safe", "finalized"]>];
export interface numberOrTagSchema extends Schema.Union<typeof numberOrTag> {
  readonly Type: NumberOrTag;
}
export declare const numberOrTagSchema: numberOrTagSchema;
export type NumberOrTag = bigint | Tag;
declare const members: readonly [schema$2, Schema.Literals<readonly ["latest", "earliest", "pending", "safe", "finalized"]>, Schema.Struct<{
  readonly blockNumber: schema$2;
}>, Schema.Struct<{
  readonly blockHash: schema$1;
  readonly requireCanonical: optional<Schema.Boolean>;
}>];
export interface schema extends Schema.Union<typeof members> {
  readonly Type: BlockId;
}
export declare const schema: schema;
export type BlockId = NumberOrTag | {
  readonly blockNumber: bigint;
} | {
  readonly blockHash: Hex;
  readonly requireCanonical?: boolean;
};

// @ethect/core/rpc/PaymasterData
declare const fields: {
  paymaster: nullish<wireSchema>;
  paymasterData: nullish<schema$1>;
  paymasterVerificationGasLimit: nullish<schema$2>;
  paymasterPostOpGasLimit: nullish<schema$2>;
  paymasterAndData: nullish<schema$1>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: PaymasterData;
}
export declare const schema: schema;
export interface PaymasterData extends Schema.Struct.Type<typeof fields> {}
declare const sponsorFields: {
  name: Schema.String;
  icon: nullish<Schema.String>;
};
export interface sponsorSchema extends Schema.Struct<typeof sponsorFields> {
  readonly Type: Sponsor;
}
export declare const sponsorSchema: sponsorSchema;
export interface Sponsor extends Schema.Struct.Type<typeof sponsorFields> {}
declare const stubFields: {
  paymaster: nullish<wireSchema>;
  paymasterData: nullish<schema$1>;
  paymasterVerificationGasLimit: nullish<schema$2>;
  paymasterPostOpGasLimit: nullish<schema$2>;
  paymasterAndData: nullish<schema$1>;
  sponsor: nullish<sponsorSchema>;
  isFinal: nullish<Schema.Boolean>;
};
export interface stubSchema extends Schema.Struct<typeof stubFields> {
  readonly Type: Stub;
}
export declare const stubSchema: stubSchema;
export interface Stub extends Schema.Struct.Type<typeof stubFields> {}

// @ethect/core/rpc/UserOperation
export declare const DELEGATED = "0x7702";
export declare const DELEGATED_BYTES: `0x7702${string}`;
declare const fields: {
  sender: wireSchema;
  nonce: schema$3;
  callData: schema$2;
  callGasLimit: schema$3;
  verificationGasLimit: schema$3;
  preVerificationGas: schema$3;
  maxFeePerGas: schema$3;
  maxPriorityFeePerGas: schema$3;
  signature: schema$2;
  eip7702Auth: nullish<schema$4>;
  factory: nullish<Schema.decodeTo<Schema.Union<readonly [wireSchema, Schema.Literal<"0x7702">]>, Schema.String, never, never>>;
  factoryData: nullish<schema$2>;
  paymaster: nullish<wireSchema>;
  paymasterVerificationGasLimit: nullish<schema$3>;
  paymasterPostOpGasLimit: nullish<schema$3>;
  paymasterData: nullish<schema$2>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: UserOperation;
}
export declare const schema: schema;
export interface UserOperation extends Schema.Struct.Type<typeof fields> {}
declare const v06Fields: {
  sender: wireSchema;
  nonce: schema$3;
  callData: schema$2;
  callGasLimit: schema$3;
  verificationGasLimit: schema$3;
  preVerificationGas: schema$3;
  maxFeePerGas: schema$3;
  maxPriorityFeePerGas: schema$3;
  signature: schema$2;
  eip7702Auth: nullish<schema$4>;
  initCode: schema$2;
  paymasterAndData: schema$2;
};
export interface v06Schema extends Schema.Struct<typeof v06Fields> {
  readonly Type: V06;
}
export declare const v06Schema: v06Schema;
export interface V06 extends Schema.Struct.Type<typeof v06Fields> {}
export declare const anySchema: Schema.Union<readonly [v06Schema, schema]>;
export type Any = typeof anySchema.Type;
export declare const unsignedSchema: Schema.Union<readonly [Schema.Struct<{
  readonly sender: wireSchema;
  readonly nonce: schema$3;
  readonly callData: schema$2;
  readonly callGasLimit: schema$3;
  readonly verificationGasLimit: schema$3;
  readonly preVerificationGas: schema$3;
  readonly maxFeePerGas: schema$3;
  readonly maxPriorityFeePerGas: schema$3;
  readonly eip7702Auth: nullish<schema$4>;
  readonly initCode: schema$2;
  readonly paymasterAndData: schema$2;
}>, Schema.Struct<{
  readonly sender: wireSchema;
  readonly nonce: schema$3;
  readonly callData: schema$2;
  readonly callGasLimit: schema$3;
  readonly verificationGasLimit: schema$3;
  readonly preVerificationGas: schema$3;
  readonly maxFeePerGas: schema$3;
  readonly maxPriorityFeePerGas: schema$3;
  readonly eip7702Auth: nullish<schema$4>;
  readonly factory: nullish<Schema.decodeTo<Schema.Union<readonly [wireSchema, Schema.Literal<"0x7702">]>, Schema.String, never, never>>;
  readonly factoryData: nullish<schema$2>;
  readonly paymaster: nullish<wireSchema>;
  readonly paymasterVerificationGasLimit: nullish<schema$3>;
  readonly paymasterPostOpGasLimit: nullish<schema$3>;
  readonly paymasterData: nullish<schema$2>;
}>]>;
export type Unsigned = typeof unsignedSchema.Type;
declare const gasFields: {
  preVerificationGas: schema$3;
  verificationGasLimit: schema$3;
  callGasLimit: schema$3;
  paymasterVerificationGasLimit: nullish<schema$3>;
  paymasterPostOpGasLimit: nullish<schema$3>;
};
export interface gasSchema extends Schema.Struct<typeof gasFields> {
  readonly Type: Gas;
}
export declare const gasSchema: gasSchema;
export interface Gas extends Schema.Struct.Type<typeof gasFields> {}
declare const feesFields: {
  maxFeePerGas: schema$3;
  maxPriorityFeePerGas: schema$3;
};
export interface feesSchema extends Schema.Struct<typeof feesFields> {
  readonly Type: Fees;
}
export declare const feesSchema: feesSchema;
export interface Fees extends Schema.Struct.Type<typeof feesFields> {}
declare const foundFields: {
  userOperation: Schema.Union<readonly [v06Schema, schema]>;
  entryPoint: wireSchema;
  blockNumber: Schema.NullOr<schema$3>;
  blockHash: Schema.NullOr<schema$1>;
  transactionHash: Schema.NullOr<schema$1>;
};
export interface foundSchema extends Schema.Struct<typeof foundFields> {
  readonly Type: Found;
}
export declare const foundSchema: foundSchema;
export interface Found extends Schema.Struct.Type<typeof foundFields> {}
declare const receiptFields: {
  userOpHash: schema$1;
  entryPoint: nullish<wireSchema>;
  sender: wireSchema;
  nonce: schema$3;
  paymaster: Schema.optionalKey<Schema.middlewareDecoding<wireSchema, never>>;
  actualGasCost: schema$3;
  actualGasUsed: schema$3;
  success: Schema.Boolean;
  reason: optional<Schema.String>;
  logs: Schema.$Array<schema$5>;
  receipt: schema$6;
};
export interface receiptSchema extends Schema.Struct<typeof receiptFields> {
  readonly Type: OperationReceipt;
}
export declare const receiptSchema: receiptSchema;
export interface OperationReceipt extends Schema.Struct.Type<typeof receiptFields> {}

// @ethect/core/rpc/AccessList
declare const entryFields: {
  address: wireSchema;
  storageKeys: Schema.$Array<schema$1>;
};
export interface entrySchema extends Schema.Struct<typeof entryFields> {
  readonly Type: Entry;
}
export declare const entrySchema: entrySchema;
export interface Entry extends Schema.Struct.Type<typeof entryFields> {}
export declare const schema: Schema.$Array<entrySchema>;
export type AccessList = typeof schema.Type;
declare const resultFields: {
  accessList: Schema.$Array<entrySchema>;
  gasUsed: schema$2;
  error: optional<Schema.String>;
};
export interface resultSchema extends Schema.Struct<typeof resultFields> {
  readonly Type: Result;
}
export declare const resultSchema: resultSchema;
export interface Result extends Schema.Struct.Type<typeof resultFields> {}

// @ethect/core/rpc/Account
declare const fields: {
  nonce: numberSchema;
  balance: schema$2;
  storageRoot: schema$1;
  codeHash: schema$1;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Account;
}
export declare const schema: schema;
export interface Account extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Authorization
declare const fields: {
  chainId: schema$2;
  nonce: schema$2;
  address: wireSchema;
  yParity: numberSchema;
  r: schema$1;
  s: schema$1;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Authorization;
}
export declare const schema: schema;
export type Authorization = Schema.Struct.Type<typeof fields>;
export declare const listSchema: Schema.$Array<schema>;
export type List = typeof listSchema.Type;

// @ethect/core/rpc/Block
export declare const headerSchema: Schema.Struct<{
  hash: Schema.NullOr<schema$1>;
  parentHash: schema$1;
  sha3Uncles: nullish<schema$1>;
  miner: Schema.NullOr<wireSchema>;
  stateRoot: schema$1;
  transactionsRoot: schema$1;
  receiptsRoot: schema$1;
  logsBloom: Schema.NullOr<schema$2>;
  difficulty: nullish<schema$3>;
  number: Schema.NullOr<schema$3>;
  gasLimit: schema$3;
  gasUsed: schema$3;
  timestamp: schema$3;
  extraData: schema$2;
  mixHash: nullish<schema$1>;
  nonce: nullish<schema$2>;
  totalDifficulty: nullish<schema$3>;
  baseFeePerGas: nullish<schema$3>;
  withdrawalsRoot: nullish<schema$1>;
  blobGasUsed: nullish<schema$3>;
  excessBlobGas: nullish<schema$3>;
  parentBeaconBlockRoot: nullish<schema$1>;
  requestsHash: nullish<schema$1>;
  blockAccessListHash: nullish<schema$1>;
  slotNumber: nullish<schema$3>;
  size: nullish<schema$3>;
}>;
export interface Header extends Schema.Schema.Type<typeof headerSchema> {}
declare const fields: {
  hash: Schema.NullOr<schema$1>;
  parentHash: schema$1;
  sha3Uncles: nullish<schema$1>;
  miner: Schema.NullOr<wireSchema>;
  stateRoot: schema$1;
  transactionsRoot: schema$1;
  receiptsRoot: schema$1;
  logsBloom: Schema.NullOr<schema$2>;
  difficulty: nullish<schema$3>;
  number: Schema.NullOr<schema$3>;
  gasLimit: schema$3;
  gasUsed: schema$3;
  timestamp: schema$3;
  extraData: schema$2;
  mixHash: nullish<schema$1>;
  nonce: nullish<schema$2>;
  totalDifficulty: nullish<schema$3>;
  baseFeePerGas: nullish<schema$3>;
  withdrawalsRoot: nullish<schema$1>;
  blobGasUsed: nullish<schema$3>;
  excessBlobGas: nullish<schema$3>;
  parentBeaconBlockRoot: nullish<schema$1>;
  requestsHash: nullish<schema$1>;
  blockAccessListHash: nullish<schema$1>;
  slotNumber: nullish<schema$3>;
  size: schema$3;
  uncles: Schema.decodeTo<Schema.$Array<schema$1>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$1>>>>, never, never>;
  withdrawals: nullish<Schema.$Array<schema$5>>;
  transactions: Schema.$Array<schema$1>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Block;
}
export declare const schema: schema;
export interface Block extends Schema.Struct.Type<typeof fields> {}
declare const fullFields: {
  hash: Schema.NullOr<schema$1>;
  parentHash: schema$1;
  sha3Uncles: nullish<schema$1>;
  miner: Schema.NullOr<wireSchema>;
  stateRoot: schema$1;
  transactionsRoot: schema$1;
  receiptsRoot: schema$1;
  logsBloom: Schema.NullOr<schema$2>;
  difficulty: nullish<schema$3>;
  number: Schema.NullOr<schema$3>;
  gasLimit: schema$3;
  gasUsed: schema$3;
  timestamp: schema$3;
  extraData: schema$2;
  mixHash: nullish<schema$1>;
  nonce: nullish<schema$2>;
  totalDifficulty: nullish<schema$3>;
  baseFeePerGas: nullish<schema$3>;
  withdrawalsRoot: nullish<schema$1>;
  blobGasUsed: nullish<schema$3>;
  excessBlobGas: nullish<schema$3>;
  parentBeaconBlockRoot: nullish<schema$1>;
  requestsHash: nullish<schema$1>;
  blockAccessListHash: nullish<schema$1>;
  slotNumber: nullish<schema$3>;
  size: schema$3;
  uncles: Schema.decodeTo<Schema.$Array<schema$1>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$1>>>>, never, never>;
  withdrawals: nullish<Schema.$Array<schema$5>>;
  transactions: Schema.$Array<schema$4>;
};
export interface fullSchema extends Schema.Struct<typeof fullFields> {
  readonly Type: Full;
}
export declare const fullSchema: fullSchema;
export interface Full extends Schema.Struct.Type<typeof fullFields> {}
export declare const anySchema: Schema.Union<readonly [schema, fullSchema]>;
export type Any = Block | Full;
export { BlockInvalid as Invalid, type Verified, verify };

// @ethect/core/rpc/BlockAccessList
declare const accountFields: {
  address: wireSchema;
  storageChanges: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly key: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>;
    readonly changes: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
      readonly index: numberSchema;
      readonly value: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>;
    }>, Schema.encodeKeys<Schema.Struct<{
      readonly index: numberSchema;
      readonly value: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>;
    }>, {
      readonly index: "blockAccessIndex";
      readonly value: "postValue";
    }>]>>;
  }>, Schema.encodeKeys<Schema.Struct<{
    readonly key: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>;
    readonly changes: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
      readonly index: numberSchema;
      readonly value: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>;
    }>, Schema.encodeKeys<Schema.Struct<{
      readonly index: numberSchema;
      readonly value: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>;
    }>, {
      readonly index: "blockAccessIndex";
      readonly value: "postValue";
    }>]>>;
  }>, {
    readonly key: "slot";
    readonly changes: "slotChanges";
  }>]>>;
  storageReads: Schema.$Array<Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>>;
  balanceChanges: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly index: numberSchema;
    readonly value: schema$2;
  }>, Schema.encodeKeys<Schema.Struct<{
    readonly index: numberSchema;
    readonly value: schema$2;
  }>, {
    readonly index: "blockAccessIndex";
    readonly value: "postBalance";
  }>]>>;
  nonceChanges: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly index: numberSchema;
    readonly value: numberSchema;
  }>, Schema.encodeKeys<Schema.Struct<{
    readonly index: numberSchema;
    readonly value: numberSchema;
  }>, {
    readonly index: "blockAccessIndex";
    readonly value: "postNonce";
  }>]>>;
  codeChanges: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly index: numberSchema;
    readonly code: schema$1;
  }>, Schema.encodeKeys<Schema.Struct<{
    readonly index: numberSchema;
    readonly code: schema$1;
  }>, {
    readonly index: "blockAccessIndex";
    readonly code: "newCode";
  }>]>>;
};
export interface accountSchema extends Schema.Struct<typeof accountFields> {
  readonly Type: Account;
}
export declare const accountSchema: accountSchema;
export interface Account extends Schema.Struct.Type<typeof accountFields> {}
export declare const schema: Schema.$Array<accountSchema>;
export type BlockAccessList = typeof schema.Type;

// @ethect/core/rpc/FeeHistory
declare const fields: {
  oldestBlock: schema$1;
  baseFeePerGas: Schema.decodeTo<Schema.$Array<schema$1>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$1>>>>, never, never>;
  gasUsedRatio: Schema.decodeTo<Schema.$Array<Schema.Number>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<Schema.Number>>>>, never, never>;
  reward: nullish<Schema.$Array<Schema.$Array<schema$1>>>;
  baseFeePerBlobGas: nullish<Schema.$Array<schema$1>>;
  blobGasUsedRatio: nullish<Schema.$Array<Schema.Number>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: FeeHistory;
}
export declare const schema: schema;
export interface FeeHistory extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Filter
export declare const topicsSchema: Schema.$Array<Schema.NullOr<Schema.Union<readonly [schema$1, Schema.$Array<schema$1>]>>>;
export type Topics = typeof topicsSchema.Type;
declare const fields: {
  address: optional<Schema.Union<readonly [wireSchema, Schema.$Array<wireSchema>]>>;
  topics: optional<Schema.$Array<Schema.NullOr<Schema.Union<readonly [schema$1, Schema.$Array<schema$1>]>>>>;
  fromBlock: optional<numberOrTagSchema>;
  toBlock: optional<numberOrTagSchema>;
  blockHash: optional<schema$1>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Filter;
}
export declare const schema: schema;
export interface Filter extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Log
declare const fields: {
  address: wireSchema;
  topics: Schema.$Array<schema$1>;
  data: schema$2;
  blockHash: Schema.NullOr<schema$1>;
  blockNumber: Schema.NullOr<schema$3>;
  blockTimestamp: nullish<schema$3>;
  transactionHash: Schema.NullOr<schema$1>;
  transactionIndex: Schema.NullOr<numberSchema>;
  logIndex: Schema.NullOr<numberSchema>;
  removed: optional<Schema.Boolean>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Log;
}
export declare const schema: schema;
export interface Log extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Proof
declare const storageFields: {
  key: schema$2;
  value: schema$3;
  proof: Schema.decodeTo<Schema.$Array<schema$2>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$2>>>>, never, never>;
};
export interface storageSchema extends Schema.Struct<typeof storageFields> {
  readonly Type: Storage;
}
export declare const storageSchema: storageSchema;
export interface Storage extends Schema.Struct.Type<typeof storageFields> {}
declare const fields: {
  address: wireSchema;
  balance: schema$3;
  nonce: numberSchema;
  codeHash: nullish<schema$1>;
  storageHash: schema$1;
  accountProof: Schema.decodeTo<Schema.$Array<schema$2>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$2>>>>, never, never>;
  storageProof: Schema.$Array<storageSchema>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Proof;
}
export declare const schema: schema;
export interface Proof extends Schema.Struct.Type<typeof fields> {}
export { ProofInvalid as Invalid, verify };

// @ethect/core/rpc/Receipt
export declare const statusSchema: Schema.Codec<"reverted" | "success", string, never, never>;
export type Status = typeof statusSchema.Type;
declare const fields: {
  type: nullish<Schema.Union<readonly [Schema.Codec<"eip1559" | "eip2930" | "eip4844" | "eip7702" | "legacy", string, never, never>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>]>>;
  status: nullish<Schema.Codec<"reverted" | "success", string, never, never>>;
  root: nullish<schema$1>;
  transactionHash: schema$1;
  transactionIndex: numberSchema;
  blockHash: schema$1;
  blockNumber: schema$4;
  blockTimestamp: nullish<schema$4>;
  from: wireSchema;
  to: Schema.NullOr<wireSchema>;
  contractAddress: nullish<wireSchema>;
  cumulativeGasUsed: schema$4;
  gasUsed: schema$4;
  effectiveGasPrice: nullish<schema$4>;
  blobGasUsed: nullish<schema$4>;
  blobGasPrice: nullish<schema$4>;
  logs: Schema.$Array<schema$3>;
  logsBloom: schema$2;
  l1Fee: nullish<schema$4>;
  operatorFeeScalar: nullish<schema$4>;
  operatorFeeConstant: nullish<schema$4>;
  daFootprintGasScalar: nullish<schema$4>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Receipt;
}
export declare const schema: schema;
export interface Receipt extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Transaction
export declare const typeSchema: Schema.Codec<"eip1559" | "eip2930" | "eip4844" | "eip7702" | "legacy", string, never, never>;
export type Type = typeof typeSchema.Type;
export declare const unknownTypeSchema: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>;
export declare const anyTypeSchema: Schema.Union<readonly [Schema.Codec<"eip1559" | "eip2930" | "eip4844" | "eip7702" | "legacy", string, never, never>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>]>;
declare const legacyFields: {
  hash: schema$2;
  from: wireSchema;
  to: Schema.NullOr<wireSchema>;
  nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  gas: schema$4;
  value: schema$4;
  input: schema$3;
  blockHash: Schema.NullOr<schema$2>;
  blockNumber: Schema.NullOr<schema$4>;
  blockTimestamp: nullish<schema$4>;
  transactionIndex: Schema.NullOr<numberSchema>;
  r: schema$3;
  s: schema$3;
  v: nullish<schema$4>;
  type: Schema.withDecodingDefaultKey<Schema.Codec<"legacy", string, never, never>, never>;
  gasPrice: schema$4;
  chainId: nullish<numberSchema>;
};
export interface legacySchema extends Schema.Struct<typeof legacyFields> {
  readonly Type: Legacy;
}
export declare const legacySchema: legacySchema;
export interface Legacy extends Schema.Struct.Type<typeof legacyFields> {}
declare const eip2930Fields: {
  hash: schema$2;
  from: wireSchema;
  to: Schema.NullOr<wireSchema>;
  nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  gas: schema$4;
  value: schema$4;
  input: schema$3;
  blockHash: Schema.NullOr<schema$2>;
  blockNumber: Schema.NullOr<schema$4>;
  blockTimestamp: nullish<schema$4>;
  transactionIndex: Schema.NullOr<numberSchema>;
  r: schema$3;
  s: schema$3;
  v: nullish<schema$4>;
  chainId: numberSchema;
  yParity: nullish<numberSchema>;
  accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  type: Schema.Codec<"eip2930", string, never, never>;
  gasPrice: schema$4;
};
export interface eip2930Schema extends Schema.Struct<typeof eip2930Fields> {
  readonly Type: Eip2930;
}
export declare const eip2930Schema: eip2930Schema;
export interface Eip2930 extends Schema.Struct.Type<typeof eip2930Fields> {}
declare const eip1559Fields: {
  hash: schema$2;
  from: wireSchema;
  to: Schema.NullOr<wireSchema>;
  nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  gas: schema$4;
  value: schema$4;
  input: schema$3;
  blockHash: Schema.NullOr<schema$2>;
  blockNumber: Schema.NullOr<schema$4>;
  blockTimestamp: nullish<schema$4>;
  transactionIndex: Schema.NullOr<numberSchema>;
  r: schema$3;
  s: schema$3;
  v: nullish<schema$4>;
  chainId: numberSchema;
  yParity: nullish<numberSchema>;
  accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  maxFeePerGas: schema$4;
  maxPriorityFeePerGas: schema$4;
  gasPrice: nullish<schema$4>;
  type: Schema.Codec<"eip1559", string, never, never>;
};
export interface eip1559Schema extends Schema.Struct<typeof eip1559Fields> {
  readonly Type: Eip1559;
}
export declare const eip1559Schema: eip1559Schema;
export interface Eip1559 extends Schema.Struct.Type<typeof eip1559Fields> {}
declare const eip4844Fields: {
  hash: schema$2;
  from: wireSchema;
  nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  gas: schema$4;
  value: schema$4;
  input: schema$3;
  blockHash: Schema.NullOr<schema$2>;
  blockNumber: Schema.NullOr<schema$4>;
  blockTimestamp: nullish<schema$4>;
  transactionIndex: Schema.NullOr<numberSchema>;
  r: schema$3;
  s: schema$3;
  v: nullish<schema$4>;
  chainId: numberSchema;
  yParity: nullish<numberSchema>;
  accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  maxFeePerGas: schema$4;
  maxPriorityFeePerGas: schema$4;
  gasPrice: nullish<schema$4>;
  type: Schema.Codec<"eip4844", string, never, never>;
  to: wireSchema;
  maxFeePerBlobGas: schema$4;
  blobVersionedHashes: Schema.$Array<schema$2>;
};
export interface eip4844Schema extends Schema.Struct<typeof eip4844Fields> {
  readonly Type: Eip4844;
}
export declare const eip4844Schema: eip4844Schema;
export interface Eip4844 extends Schema.Struct.Type<typeof eip4844Fields> {}
declare const eip7702Fields: {
  hash: schema$2;
  from: wireSchema;
  nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  gas: schema$4;
  value: schema$4;
  input: schema$3;
  blockHash: Schema.NullOr<schema$2>;
  blockNumber: Schema.NullOr<schema$4>;
  blockTimestamp: nullish<schema$4>;
  transactionIndex: Schema.NullOr<numberSchema>;
  r: schema$3;
  s: schema$3;
  v: nullish<schema$4>;
  chainId: numberSchema;
  yParity: nullish<numberSchema>;
  accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  maxFeePerGas: schema$4;
  maxPriorityFeePerGas: schema$4;
  gasPrice: nullish<schema$4>;
  type: Schema.Codec<"eip7702", string, never, never>;
  to: wireSchema;
  authorizationList: Schema.$Array<schema$1>;
};
export interface eip7702Schema extends Schema.Struct<typeof eip7702Fields> {
  readonly Type: Eip7702;
}
export declare const eip7702Schema: eip7702Schema;
export interface Eip7702 extends Schema.Struct.Type<typeof eip7702Fields> {}
declare const unknownFields: {
  hash: schema$2;
  from: wireSchema;
  blockHash: Schema.NullOr<schema$2>;
  blockNumber: Schema.NullOr<schema$4>;
  blockTimestamp: nullish<schema$4>;
  transactionIndex: Schema.NullOr<numberSchema>;
  v: nullish<schema$4>;
  to: optional<Schema.NullOr<wireSchema>>;
  nonce: nullish<Schema.decodeTo<Schema.Number, schema$4, never, never>>;
  gas: nullish<schema$4>;
  value: nullish<schema$4>;
  input: nullish<schema$3>;
  r: nullish<schema$3>;
  s: nullish<schema$3>;
  type: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>;
};
export interface unknownSchema extends Schema.Struct<typeof unknownFields> {
  readonly Type: Unknown;
}
export declare const unknownSchema: unknownSchema;
export interface Unknown extends Schema.Struct.Type<typeof unknownFields> {}
declare const members: readonly [Schema.Struct<{
  readonly hash: schema$2;
  readonly from: wireSchema;
  readonly to: Schema.NullOr<wireSchema>;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly blockHash: Schema.NullOr<schema$2>;
  readonly blockNumber: Schema.NullOr<schema$4>;
  readonly blockTimestamp: nullish<schema$4>;
  readonly transactionIndex: Schema.NullOr<numberSchema>;
  readonly r: schema$3;
  readonly s: schema$3;
  readonly v: nullish<schema$4>;
  readonly gasPrice: schema$4;
  readonly chainId: nullish<numberSchema>;
  readonly type: Schema.decodeTo<Schema.Literal<"legacy">, Schema.Literal<"0x0">, never, never>;
}>, Schema.Struct<{
  readonly hash: schema$2;
  readonly from: wireSchema;
  readonly to: Schema.NullOr<wireSchema>;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly blockHash: Schema.NullOr<schema$2>;
  readonly blockNumber: Schema.NullOr<schema$4>;
  readonly blockTimestamp: nullish<schema$4>;
  readonly transactionIndex: Schema.NullOr<numberSchema>;
  readonly r: schema$3;
  readonly s: schema$3;
  readonly v: nullish<schema$4>;
  readonly chainId: numberSchema;
  readonly yParity: nullish<numberSchema>;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly gasPrice: schema$4;
  readonly type: Schema.decodeTo<Schema.Literal<"eip2930">, Schema.Literal<"0x1">, never, never>;
}>, Schema.Struct<{
  readonly hash: schema$2;
  readonly from: wireSchema;
  readonly to: Schema.NullOr<wireSchema>;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly blockHash: Schema.NullOr<schema$2>;
  readonly blockNumber: Schema.NullOr<schema$4>;
  readonly blockTimestamp: nullish<schema$4>;
  readonly transactionIndex: Schema.NullOr<numberSchema>;
  readonly r: schema$3;
  readonly s: schema$3;
  readonly v: nullish<schema$4>;
  readonly chainId: numberSchema;
  readonly yParity: nullish<numberSchema>;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly maxFeePerGas: schema$4;
  readonly maxPriorityFeePerGas: schema$4;
  readonly gasPrice: nullish<schema$4>;
  readonly type: Schema.decodeTo<Schema.Literal<"eip1559">, Schema.Literal<"0x2">, never, never>;
}>, Schema.Struct<{
  readonly hash: schema$2;
  readonly from: wireSchema;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly blockHash: Schema.NullOr<schema$2>;
  readonly blockNumber: Schema.NullOr<schema$4>;
  readonly blockTimestamp: nullish<schema$4>;
  readonly transactionIndex: Schema.NullOr<numberSchema>;
  readonly r: schema$3;
  readonly s: schema$3;
  readonly v: nullish<schema$4>;
  readonly chainId: numberSchema;
  readonly yParity: nullish<numberSchema>;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly maxFeePerGas: schema$4;
  readonly maxPriorityFeePerGas: schema$4;
  readonly gasPrice: nullish<schema$4>;
  readonly to: wireSchema;
  readonly maxFeePerBlobGas: schema$4;
  readonly blobVersionedHashes: Schema.$Array<schema$2>;
  readonly type: Schema.decodeTo<Schema.Literal<"eip4844">, Schema.Literal<"0x3">, never, never>;
}>, Schema.Struct<{
  readonly hash: schema$2;
  readonly from: wireSchema;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly blockHash: Schema.NullOr<schema$2>;
  readonly blockNumber: Schema.NullOr<schema$4>;
  readonly blockTimestamp: nullish<schema$4>;
  readonly transactionIndex: Schema.NullOr<numberSchema>;
  readonly r: schema$3;
  readonly s: schema$3;
  readonly v: nullish<schema$4>;
  readonly chainId: numberSchema;
  readonly yParity: nullish<numberSchema>;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly maxFeePerGas: schema$4;
  readonly maxPriorityFeePerGas: schema$4;
  readonly gasPrice: nullish<schema$4>;
  readonly to: wireSchema;
  readonly authorizationList: Schema.$Array<schema$1>;
  readonly type: Schema.decodeTo<Schema.Literal<"eip7702">, Schema.Literal<"0x4">, never, never>;
}>, legacySchema, eip2930Schema, eip1559Schema, eip4844Schema, eip7702Schema, unknownSchema];
export interface schema extends Schema.Union<typeof members> {
  readonly Type: Transaction;
}
export declare const schema: schema;
export type Transaction = Legacy | Eip2930 | Eip1559 | Eip4844 | Eip7702 | Unknown;
export declare const unsignedSchema: Schema.Union<readonly [Schema.Struct<{
  readonly to: Schema.NullOr<wireSchema>;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly type: Schema.withDecodingDefaultKey<Schema.Codec<"legacy", string, never, never>, never>;
  readonly gasPrice: schema$4;
  readonly chainId: nullish<numberSchema>;
}>, Schema.Struct<{
  readonly to: Schema.NullOr<wireSchema>;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly chainId: numberSchema;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly type: Schema.Codec<"eip2930", string, never, never>;
  readonly gasPrice: schema$4;
}>, Schema.Struct<{
  readonly to: Schema.NullOr<wireSchema>;
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly chainId: numberSchema;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly maxFeePerGas: schema$4;
  readonly maxPriorityFeePerGas: schema$4;
  readonly gasPrice: nullish<schema$4>;
  readonly type: Schema.Codec<"eip1559", string, never, never>;
}>, Schema.Struct<{
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly chainId: numberSchema;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly maxFeePerGas: schema$4;
  readonly maxPriorityFeePerGas: schema$4;
  readonly gasPrice: nullish<schema$4>;
  readonly type: Schema.Codec<"eip4844", string, never, never>;
  readonly to: wireSchema;
  readonly maxFeePerBlobGas: schema$4;
  readonly blobVersionedHashes: Schema.$Array<schema$2>;
}>, Schema.Struct<{
  readonly nonce: Schema.decodeTo<Schema.Number, schema$4, never, never>;
  readonly gas: schema$4;
  readonly value: schema$4;
  readonly input: schema$3;
  readonly chainId: numberSchema;
  readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
  readonly maxFeePerGas: schema$4;
  readonly maxPriorityFeePerGas: schema$4;
  readonly gasPrice: nullish<schema$4>;
  readonly type: Schema.Codec<"eip7702", string, never, never>;
  readonly to: wireSchema;
  readonly authorizationList: Schema.$Array<schema$1>;
}>]>;
export type Unsigned = typeof unsignedSchema.Type;

// @ethect/core/rpc/Withdrawal
declare const fields: {
  index: schema$1;
  validatorIndex: schema$1;
  address: wireSchema;
  amount: schema$1;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Withdrawal;
}
export declare const schema: schema;
export interface Withdrawal extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/BlockOverride
declare const fields: {
  number: optional<schema$2>;
  time: optional<schema$2>;
  gasLimit: optional<schema$2>;
  feeRecipient: optional<wireSchema>;
  prevRandao: optional<schema$1>;
  baseFeePerGas: optional<schema$2>;
  blobBaseFee: optional<schema$2>;
  withdrawals: optional<Schema.$Array<schema$3>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: BlockOverride;
}
export declare const schema: schema;
export interface BlockOverride extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Simulate
declare const payloadFields: {
  blockStateCalls: Schema.$Array<Schema.Struct<{
    readonly blockOverrides: optional<schema$4>;
    readonly stateOverrides: optional<schema$8>;
    readonly calls: optional<Schema.$Array<schema$9>>;
  }>>;
  traceTransfers: optional<Schema.Boolean>;
  validation: optional<Schema.Boolean>;
  returnFullTransactions: optional<Schema.Literal<false>>;
};
export interface payloadSchema extends Schema.Struct<typeof payloadFields> {
  readonly Type: Payload;
}
export declare const payloadSchema: payloadSchema;
export interface Payload extends Schema.Struct.Type<typeof payloadFields> {}
declare const fullPayloadFields: {
  blockStateCalls: Schema.$Array<Schema.Struct<{
    readonly blockOverrides: optional<schema$4>;
    readonly stateOverrides: optional<schema$8>;
    readonly calls: optional<Schema.$Array<schema$9>>;
  }>>;
  traceTransfers: optional<Schema.Boolean>;
  validation: optional<Schema.Boolean>;
  returnFullTransactions: Schema.Literal<true>;
};
export interface fullPayloadSchema extends Schema.Struct<typeof fullPayloadFields> {
  readonly Type: FullPayload;
}
export declare const fullPayloadSchema: fullPayloadSchema;
export interface FullPayload extends Schema.Struct.Type<typeof fullPayloadFields> {}
declare const callFields: {
  status: Schema.Codec<"failure" | "success", string, never, never>;
  returnData: schema$5;
  gasUsed: schema$7;
  maxUsedGas: nullish<schema$7>;
  logs: optional<Schema.$Array<schema$6>>;
  error: optional<Schema.Struct<{
    readonly message: Schema.String;
    readonly data: Schema.optional<Schema.Unknown>;
    readonly code: Schema.withDecodingDefaultKey<Schema.Number, never>;
  }>>;
};
export interface callSchema extends Schema.Struct<typeof callFields> {
  readonly Type: Call;
}
export declare const callSchema: callSchema;
export interface Call extends Schema.Struct.Type<typeof callFields> {}
export declare const schema: Schema.$Array<Schema.Struct<{
  readonly hash: Schema.NullOr<schema$1>;
  readonly parentHash: schema$1;
  readonly sha3Uncles: nullish<schema$1>;
  readonly miner: Schema.NullOr<wireSchema>;
  readonly stateRoot: schema$1;
  readonly transactionsRoot: schema$1;
  readonly receiptsRoot: schema$1;
  readonly logsBloom: Schema.NullOr<schema$5>;
  readonly difficulty: nullish<schema$7>;
  readonly number: Schema.NullOr<schema$7>;
  readonly gasLimit: schema$7;
  readonly gasUsed: schema$7;
  readonly timestamp: schema$7;
  readonly extraData: schema$5;
  readonly mixHash: nullish<schema$1>;
  readonly nonce: nullish<schema$5>;
  readonly totalDifficulty: nullish<schema$7>;
  readonly baseFeePerGas: nullish<schema$7>;
  readonly withdrawalsRoot: nullish<schema$1>;
  readonly blobGasUsed: nullish<schema$7>;
  readonly excessBlobGas: nullish<schema$7>;
  readonly parentBeaconBlockRoot: nullish<schema$1>;
  readonly requestsHash: nullish<schema$1>;
  readonly blockAccessListHash: nullish<schema$1>;
  readonly slotNumber: nullish<schema$7>;
  readonly size: schema$7;
  readonly uncles: Schema.decodeTo<Schema.$Array<schema$1>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$1>>>>, never, never>;
  readonly withdrawals: nullish<Schema.$Array<schema$2>>;
  readonly transactions: Schema.$Array<schema$1>;
  readonly calls: Schema.$Array<callSchema>;
}>>;
export type Simulate = typeof schema.Type;
export declare const fullSchema: Schema.$Array<Schema.Struct<{
  readonly hash: Schema.NullOr<schema$1>;
  readonly parentHash: schema$1;
  readonly sha3Uncles: nullish<schema$1>;
  readonly miner: Schema.NullOr<wireSchema>;
  readonly stateRoot: schema$1;
  readonly transactionsRoot: schema$1;
  readonly receiptsRoot: schema$1;
  readonly logsBloom: Schema.NullOr<schema$5>;
  readonly difficulty: nullish<schema$7>;
  readonly number: Schema.NullOr<schema$7>;
  readonly gasLimit: schema$7;
  readonly gasUsed: schema$7;
  readonly timestamp: schema$7;
  readonly extraData: schema$5;
  readonly mixHash: nullish<schema$1>;
  readonly nonce: nullish<schema$5>;
  readonly totalDifficulty: nullish<schema$7>;
  readonly baseFeePerGas: nullish<schema$7>;
  readonly withdrawalsRoot: nullish<schema$1>;
  readonly blobGasUsed: nullish<schema$7>;
  readonly excessBlobGas: nullish<schema$7>;
  readonly parentBeaconBlockRoot: nullish<schema$1>;
  readonly requestsHash: nullish<schema$1>;
  readonly blockAccessListHash: nullish<schema$1>;
  readonly slotNumber: nullish<schema$7>;
  readonly size: schema$7;
  readonly uncles: Schema.decodeTo<Schema.$Array<schema$1>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$1>>>>, never, never>;
  readonly withdrawals: nullish<Schema.$Array<schema$2>>;
  readonly transactions: Schema.$Array<schema$3>;
  readonly calls: Schema.$Array<callSchema>;
}>>;
export type Full = typeof fullSchema.Type;

// @ethect/core/rpc/StateOverride
declare const accountFields: {
  balance: optional<schema$2>;
  nonce: optional<numberSchema>;
  code: optional<schema$1>;
  state: optional<Schema.Codec<{
    readonly [x: `0x${string}`]: `0x${string}`;
  }, {
    readonly [x: string]: string;
  }, never, never>>;
  stateDiff: optional<Schema.Codec<{
    readonly [x: `0x${string}`]: `0x${string}`;
  }, {
    readonly [x: string]: string;
  }, never, never>>;
  movePrecompileToAddress: optional<wireSchema>;
};
export interface accountSchema extends Schema.Struct<typeof accountFields> {
  readonly Type: Account;
}
export declare const accountSchema: accountSchema;
export interface Account extends Schema.Struct.Type<typeof accountFields> {}
export interface schema extends Schema.Codec<StateOverride, Schema.Record.Encoded<wireSchema, accountSchema>> {}
export declare const schema: schema;
export type StateOverride = {
  readonly [address: Address]: Account;
};

// @ethect/core/rpc/TransactionRequest
declare const fields: {
  type: optional<Schema.Union<readonly [Schema.Codec<"eip1559" | "eip2930" | "eip4844" | "eip7702" | "legacy", string, never, never>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>]>>;
  from: optional<wireSchema>;
  to: optional<Schema.NullOr<wireSchema>>;
  nonce: optional<numberSchema>;
  gas: optional<schema$4>;
  value: optional<schema$4>;
  data: optional<schema$3>;
  input: optional<schema$3>;
  gasPrice: optional<schema$4>;
  maxFeePerGas: optional<schema$4>;
  maxPriorityFeePerGas: optional<schema$4>;
  maxFeePerBlobGas: optional<schema$4>;
  chainId: optional<numberSchema>;
  accessList: optional<Schema.$Array<entrySchema>>;
  blobVersionedHashes: optional<Schema.$Array<schema$2>>;
  blobs: optional<Schema.$Array<schema$3>>;
  commitments: optional<Schema.$Array<schema$3>>;
  proofs: optional<Schema.$Array<schema$3>>;
  authorizationList: optional<Schema.$Array<schema$1>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: TransactionRequest;
}
export declare const schema: schema;
export interface TransactionRequest extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/Capabilities
declare const resourceFields: {
  disabled: Schema.Boolean;
  oldestBlock: optional<schema$2>;
  deleteStrategy: optional<Schema.Struct<{
    readonly type: Schema.String;
    readonly retentionBlocks: optional<schema$2>;
  }>>;
};
export interface resourceSchema extends Schema.Struct<typeof resourceFields> {
  readonly Type: Resource;
}
export declare const resourceSchema: resourceSchema;
export interface Resource extends Schema.Struct.Type<typeof resourceFields> {}
declare const fields: {
  head: Schema.Struct<{
    readonly number: schema$2;
    readonly hash: schema$1;
  }>;
  state: resourceSchema;
  tx: resourceSchema;
  logs: resourceSchema;
  receipts: resourceSchema;
  blocks: resourceSchema;
  stateproofs: resourceSchema;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Capabilities;
}
export declare const schema: schema;
export interface Capabilities extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/ChainConfig
declare const forkFields: {
  activationTime: nullish<Schema.Number>;
  activationBlock: nullish<Schema.Number>;
  blobSchedule: Schema.NullOr<Schema.Struct<{
    readonly baseFeeUpdateFraction: Schema.Number;
    readonly max: Schema.Number;
    readonly target: Schema.Number;
  }>>;
  chainId: numberSchema;
  forkId: schema$1;
  precompiles: Schema.$Record<Schema.String, wireSchema>;
  systemContracts: Schema.$Record<Schema.String, wireSchema>;
};
export interface forkSchema extends Schema.Struct<typeof forkFields> {
  readonly Type: Fork;
}
export declare const forkSchema: forkSchema;
export interface Fork extends Schema.Struct.Type<typeof forkFields> {}
declare const fields: {
  current: Schema.NullOr<forkSchema>;
  next: Schema.NullOr<forkSchema>;
  last: Schema.NullOr<forkSchema>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: ChainConfig;
}
export declare const schema: schema;
export interface ChainConfig extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/MineOptions
declare const fields: {
  timestamp: optional<schema$1>;
  blocks: optional<Schema.Number>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: MineOptions;
}
export declare const schema: schema;
export interface MineOptions extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/MinedBlock
declare const fields: {
  hash: Schema.NullOr<schema$1>;
  parentHash: schema$1;
  sha3Uncles: nullish<schema$1>;
  miner: Schema.NullOr<wireSchema>;
  stateRoot: schema$1;
  transactionsRoot: schema$1;
  receiptsRoot: schema$1;
  logsBloom: Schema.NullOr<schema$5>;
  difficulty: nullish<schema$2>;
  number: Schema.NullOr<schema$2>;
  gasLimit: schema$2;
  gasUsed: schema$2;
  timestamp: schema$2;
  extraData: schema$5;
  mixHash: nullish<schema$1>;
  nonce: nullish<schema$5>;
  totalDifficulty: nullish<schema$2>;
  baseFeePerGas: nullish<schema$2>;
  withdrawalsRoot: nullish<schema$1>;
  blobGasUsed: nullish<schema$2>;
  excessBlobGas: nullish<schema$2>;
  parentBeaconBlockRoot: nullish<schema$1>;
  requestsHash: nullish<schema$1>;
  blockAccessListHash: nullish<schema$1>;
  slotNumber: nullish<schema$2>;
  size: schema$2;
  uncles: Schema.decodeTo<Schema.$Array<schema$1>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<schema$1>>>>, never, never>;
  withdrawals: nullish<Schema.$Array<schema$3>>;
  transactions: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly hash: schema$1;
    readonly from: wireSchema;
    readonly to: Schema.NullOr<wireSchema>;
    readonly nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    readonly gas: schema$2;
    readonly value: schema$2;
    readonly input: schema$5;
    readonly blockHash: Schema.NullOr<schema$1>;
    readonly blockNumber: Schema.NullOr<schema$2>;
    readonly blockTimestamp: nullish<schema$2>;
    readonly transactionIndex: Schema.NullOr<numberSchema>;
    readonly r: schema$5;
    readonly s: schema$5;
    readonly v: nullish<schema$2>;
    readonly gasPrice: schema$2;
    readonly chainId: nullish<numberSchema>;
    readonly type: Schema.decodeTo<Schema.Literal<"legacy">, Schema.Literal<"0x0">, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    readonly hash: schema$1;
    readonly from: wireSchema;
    readonly to: Schema.NullOr<wireSchema>;
    readonly nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    readonly gas: schema$2;
    readonly value: schema$2;
    readonly input: schema$5;
    readonly blockHash: Schema.NullOr<schema$1>;
    readonly blockNumber: Schema.NullOr<schema$2>;
    readonly blockTimestamp: nullish<schema$2>;
    readonly transactionIndex: Schema.NullOr<numberSchema>;
    readonly r: schema$5;
    readonly s: schema$5;
    readonly v: nullish<schema$2>;
    readonly chainId: numberSchema;
    readonly yParity: nullish<numberSchema>;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly gasPrice: schema$2;
    readonly type: Schema.decodeTo<Schema.Literal<"eip2930">, Schema.Literal<"0x1">, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    readonly hash: schema$1;
    readonly from: wireSchema;
    readonly to: Schema.NullOr<wireSchema>;
    readonly nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    readonly gas: schema$2;
    readonly value: schema$2;
    readonly input: schema$5;
    readonly blockHash: Schema.NullOr<schema$1>;
    readonly blockNumber: Schema.NullOr<schema$2>;
    readonly blockTimestamp: nullish<schema$2>;
    readonly transactionIndex: Schema.NullOr<numberSchema>;
    readonly r: schema$5;
    readonly s: schema$5;
    readonly v: nullish<schema$2>;
    readonly chainId: numberSchema;
    readonly yParity: nullish<numberSchema>;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly maxFeePerGas: schema$2;
    readonly maxPriorityFeePerGas: schema$2;
    readonly gasPrice: nullish<schema$2>;
    readonly type: Schema.decodeTo<Schema.Literal<"eip1559">, Schema.Literal<"0x2">, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    readonly hash: schema$1;
    readonly from: wireSchema;
    readonly nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    readonly gas: schema$2;
    readonly value: schema$2;
    readonly input: schema$5;
    readonly blockHash: Schema.NullOr<schema$1>;
    readonly blockNumber: Schema.NullOr<schema$2>;
    readonly blockTimestamp: nullish<schema$2>;
    readonly transactionIndex: Schema.NullOr<numberSchema>;
    readonly r: schema$5;
    readonly s: schema$5;
    readonly v: nullish<schema$2>;
    readonly chainId: numberSchema;
    readonly yParity: nullish<numberSchema>;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly maxFeePerGas: schema$2;
    readonly maxPriorityFeePerGas: schema$2;
    readonly gasPrice: nullish<schema$2>;
    readonly to: wireSchema;
    readonly maxFeePerBlobGas: schema$2;
    readonly blobVersionedHashes: Schema.$Array<schema$1>;
    readonly type: Schema.decodeTo<Schema.Literal<"eip4844">, Schema.Literal<"0x3">, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    readonly hash: schema$1;
    readonly from: wireSchema;
    readonly nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    readonly gas: schema$2;
    readonly value: schema$2;
    readonly input: schema$5;
    readonly blockHash: Schema.NullOr<schema$1>;
    readonly blockNumber: Schema.NullOr<schema$2>;
    readonly blockTimestamp: nullish<schema$2>;
    readonly transactionIndex: Schema.NullOr<numberSchema>;
    readonly r: schema$5;
    readonly s: schema$5;
    readonly v: nullish<schema$2>;
    readonly chainId: numberSchema;
    readonly yParity: nullish<numberSchema>;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly maxFeePerGas: schema$2;
    readonly maxPriorityFeePerGas: schema$2;
    readonly gasPrice: nullish<schema$2>;
    readonly to: wireSchema;
    readonly authorizationList: Schema.$Array<schema$4>;
    readonly type: Schema.decodeTo<Schema.Literal<"eip7702">, Schema.Literal<"0x4">, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    hash: schema$1;
    from: wireSchema;
    to: Schema.NullOr<wireSchema>;
    nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    gas: schema$2;
    value: schema$2;
    input: schema$5;
    blockHash: Schema.NullOr<schema$1>;
    blockNumber: Schema.NullOr<schema$2>;
    blockTimestamp: nullish<schema$2>;
    transactionIndex: Schema.NullOr<numberSchema>;
    r: schema$5;
    s: schema$5;
    v: nullish<schema$2>;
    type: Schema.withDecodingDefaultKey<Schema.Codec<"legacy", string, never, never>, never>;
    gasPrice: schema$2;
    chainId: nullish<numberSchema>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    hash: schema$1;
    from: wireSchema;
    to: Schema.NullOr<wireSchema>;
    nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    gas: schema$2;
    value: schema$2;
    input: schema$5;
    blockHash: Schema.NullOr<schema$1>;
    blockNumber: Schema.NullOr<schema$2>;
    blockTimestamp: nullish<schema$2>;
    transactionIndex: Schema.NullOr<numberSchema>;
    r: schema$5;
    s: schema$5;
    v: nullish<schema$2>;
    chainId: numberSchema;
    yParity: nullish<numberSchema>;
    accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    type: Schema.Codec<"eip2930", string, never, never>;
    gasPrice: schema$2;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    hash: schema$1;
    from: wireSchema;
    to: Schema.NullOr<wireSchema>;
    nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    gas: schema$2;
    value: schema$2;
    input: schema$5;
    blockHash: Schema.NullOr<schema$1>;
    blockNumber: Schema.NullOr<schema$2>;
    blockTimestamp: nullish<schema$2>;
    transactionIndex: Schema.NullOr<numberSchema>;
    r: schema$5;
    s: schema$5;
    v: nullish<schema$2>;
    chainId: numberSchema;
    yParity: nullish<numberSchema>;
    accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    maxFeePerGas: schema$2;
    maxPriorityFeePerGas: schema$2;
    gasPrice: nullish<schema$2>;
    type: Schema.Codec<"eip1559", string, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    hash: schema$1;
    from: wireSchema;
    nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    gas: schema$2;
    value: schema$2;
    input: schema$5;
    blockHash: Schema.NullOr<schema$1>;
    blockNumber: Schema.NullOr<schema$2>;
    blockTimestamp: nullish<schema$2>;
    transactionIndex: Schema.NullOr<numberSchema>;
    r: schema$5;
    s: schema$5;
    v: nullish<schema$2>;
    chainId: numberSchema;
    yParity: nullish<numberSchema>;
    accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    maxFeePerGas: schema$2;
    maxPriorityFeePerGas: schema$2;
    gasPrice: nullish<schema$2>;
    type: Schema.Codec<"eip4844", string, never, never>;
    to: wireSchema;
    maxFeePerBlobGas: schema$2;
    blobVersionedHashes: Schema.$Array<schema$1>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    hash: schema$1;
    from: wireSchema;
    nonce: Schema.decodeTo<Schema.Number, schema$2, never, never>;
    gas: schema$2;
    value: schema$2;
    input: schema$5;
    blockHash: Schema.NullOr<schema$1>;
    blockNumber: Schema.NullOr<schema$2>;
    blockTimestamp: nullish<schema$2>;
    transactionIndex: Schema.NullOr<numberSchema>;
    r: schema$5;
    s: schema$5;
    v: nullish<schema$2>;
    chainId: numberSchema;
    yParity: nullish<numberSchema>;
    accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    maxFeePerGas: schema$2;
    maxPriorityFeePerGas: schema$2;
    gasPrice: nullish<schema$2>;
    type: Schema.Codec<"eip7702", string, never, never>;
    to: wireSchema;
    authorizationList: Schema.$Array<schema$4>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>, Schema.Struct<{
    hash: schema$1;
    from: wireSchema;
    blockHash: Schema.NullOr<schema$1>;
    blockNumber: Schema.NullOr<schema$2>;
    blockTimestamp: nullish<schema$2>;
    transactionIndex: Schema.NullOr<numberSchema>;
    v: nullish<schema$2>;
    to: optional<Schema.NullOr<wireSchema>>;
    nonce: nullish<Schema.decodeTo<Schema.Number, schema$2, never, never>>;
    gas: nullish<schema$2>;
    value: nullish<schema$2>;
    input: nullish<schema$5>;
    r: nullish<schema$5>;
    s: nullish<schema$5>;
    type: Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>;
    readonly output: optional<schema$5>;
    readonly revertReason: optional<Schema.String>;
  }>]>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: MinedBlock;
}
export declare const schema: schema;
export interface MinedBlock extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/NodeInfo
declare const fields: {
  currentBlockNumber: schema$2;
  currentBlockTimestamp: Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>;
  currentBlockHash: schema$1;
  hardFork: Schema.String;
  transactionOrder: Schema.Literals<readonly ["fees", "fifo"]>;
  environment: Schema.Struct<{
    readonly baseFee: schema$2;
    readonly chainId: Schema.Number;
    readonly gasLimit: schema$2;
    readonly gasPrice: schema$2;
  }>;
  forkConfig: Schema.Struct<{
    readonly forkUrl: Schema.NullOr<Schema.String>;
    readonly forkBlockNumber: Schema.NullOr<Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>>;
    readonly forkRetryBackoff: Schema.NullOr<Schema.Number>;
  }>;
  network: nullish<Schema.String>;
  blobParams: optional<Schema.Struct<{
    readonly targetBlobCount: Schema.Number;
    readonly maxBlobCount: Schema.Number;
    readonly updateFraction: schema$2;
    readonly minBlobFee: schema$2;
    readonly maxBlobsPerTx: Schema.Number;
    readonly blobBaseCost: Schema.Number;
  }>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: NodeInfo;
}
export declare const schema: schema;
export interface NodeInfo extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/NodeMetadata
declare const fields: {
  clientVersion: Schema.String;
  clientSemver: nullish<Schema.String>;
  clientCommitSha: nullish<Schema.String>;
  chainId: Schema.Number;
  instanceId: schema$1;
  latestBlockNumber: Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>;
  latestBlockHash: schema$1;
  forkedNetwork: Schema.NullOr<Schema.Struct<{
    readonly chainId: Schema.Number;
    readonly forkBlockNumber: Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>;
    readonly forkBlockHash: schema$1;
  }>>;
  snapshots: Schema.Codec<{
    readonly [x: `0x${string}`]: readonly [bigint, `0x${string}`];
  }, {
    readonly [x: string]: readonly [number, string];
  }, never, never>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: NodeMetadata;
}
export declare const schema: schema;
export interface NodeMetadata extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/SyncStatus
declare const progressFields: {
  startingBlock: nullish<schema$1>;
  currentBlock: nullish<schema$1>;
  highestBlock: nullish<schema$1>;
};
export interface progressSchema extends Schema.Struct<typeof progressFields> {
  readonly Type: Progress;
}
export declare const progressSchema: progressSchema;
export interface Progress extends Schema.Struct.Type<typeof progressFields> {}
declare const members: readonly [Schema.Literal<false>, Schema.decodeTo<Schema.Literal<false>, Schema.Struct<{
  readonly syncing: Schema.Literal<false>;
}>, never, never>, progressSchema, Schema.decodeTo<Schema.toType<progressSchema>, Schema.Struct<{
  readonly blockNum: Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>;
}>, never, never>];
export interface schema extends Schema.Union<typeof members> {
  readonly Type: SyncStatus;
}
export declare const schema: schema;
export type SyncStatus = false | Progress;

// @ethect/core/rpc/TransactionPool
export declare const statusSchema: Schema.Struct<{
  readonly pending: Schema.Union<readonly [numberSchema, Schema.Number]>;
  readonly queued: Schema.Union<readonly [numberSchema, Schema.Number]>;
}>;
export type Status = typeof statusSchema.Type;
export declare const fromSchema: Schema.Struct<{
  readonly pending: Schema.$Record<Schema.String, schema$1>;
  readonly queued: Schema.$Record<Schema.String, schema$1>;
}>;
export type From = typeof fromSchema.Type;
export declare const schema: Schema.Struct<{
  readonly pending: Schema.Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: Transaction;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
        readonly type: "0x0";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly gasPrice: string;
        readonly type: "0x1";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: "0x2";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
        readonly type: "0x3";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
        readonly type: "0x4";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly type?: string;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly type: string;
        readonly gasPrice: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly v?: string | null | undefined;
        readonly to?: string | null | undefined;
        readonly nonce?: string | null | undefined;
        readonly gas?: string | null | undefined;
        readonly value?: string | null | undefined;
        readonly input?: string | null | undefined;
        readonly r?: string | null | undefined;
        readonly s?: string | null | undefined;
        readonly type: string;
      };
    };
  }, never, never>;
  readonly queued: Schema.Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: Transaction;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
        readonly type: "0x0";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly gasPrice: string;
        readonly type: "0x1";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: "0x2";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
        readonly type: "0x3";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
        readonly type: "0x4";
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly type?: string;
        readonly gasPrice: string;
        readonly chainId?: string | null | undefined;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly type: string;
        readonly gasPrice: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly to: string | null;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly maxFeePerBlobGas: string;
        readonly blobVersionedHashes: readonly string[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly nonce: string;
        readonly gas: string;
        readonly value: string;
        readonly input: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly r: string;
        readonly s: string;
        readonly v?: string | null | undefined;
        readonly chainId: string;
        readonly yParity?: string | null | undefined;
        readonly accessList?: readonly {
          readonly address: string;
          readonly storageKeys: readonly string[];
        }[] | null | undefined;
        readonly maxFeePerGas: string;
        readonly maxPriorityFeePerGas: string;
        readonly gasPrice?: string | null | undefined;
        readonly type: string;
        readonly to: string;
        readonly authorizationList: readonly {
          readonly chainId: string;
          readonly nonce: string;
          readonly address: string;
          readonly yParity: string;
          readonly r: string;
          readonly s: string;
        }[];
      } | {
        readonly hash: string;
        readonly from: string;
        readonly blockHash: string | null;
        readonly blockNumber: string | null;
        readonly blockTimestamp?: string | null | undefined;
        readonly transactionIndex: string | null;
        readonly v?: string | null | undefined;
        readonly to?: string | null | undefined;
        readonly nonce?: string | null | undefined;
        readonly gas?: string | null | undefined;
        readonly value?: string | null | undefined;
        readonly input?: string | null | undefined;
        readonly r?: string | null | undefined;
        readonly s?: string | null | undefined;
        readonly type: string;
      };
    };
  }, never, never>;
}>;
export type TransactionPool = typeof schema.Type;
export declare const inspectSchema: Schema.Struct<{
  readonly pending: Schema.Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: string;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: string;
    };
  }, never, never>;
  readonly queued: Schema.Codec<{
    readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: {
      readonly [x: string]: string;
    };
  }, {
    readonly [x: string]: {
      readonly [x: string]: string;
    };
  }, never, never>;
}>;
export type Inspect = typeof inspectSchema.Type;

// @ethect/core/rpc/CallFrame
declare const configFields: {
  onlyTopCall: optional<Schema.Boolean>;
  withLog: optional<Schema.Boolean>;
};
export interface configSchema extends Schema.Struct<typeof configFields> {
  readonly Type: Config;
}
export declare const configSchema: configSchema;
export interface Config extends Schema.Struct.Type<typeof configFields> {}
declare const logFields: {
  address: wireSchema;
  topics: Schema.$Array<schema$1>;
  data: schema$2;
  position: nullish<numberSchema>;
  index: nullish<numberSchema>;
};
export interface logSchema extends Schema.Struct<typeof logFields> {
  readonly Type: Log;
}
export declare const logSchema: logSchema;
export interface Log extends Schema.Struct.Type<typeof logFields> {}
declare const own: Schema.Struct<{
  readonly type: Schema.String;
  readonly from: wireSchema;
  readonly to: nullish<wireSchema>;
  readonly value: nullish<schema$3>;
  readonly gas: schema$3;
  readonly gasUsed: schema$3;
  readonly regularGasUsed: nullish<schema$3>;
  readonly stateGasUsed: nullish<Schema.Union<readonly [schema$3, Schema.decodeTo<Schema.BigInt, Schema.String, never, never>]>>;
  readonly stateGasReservoir: nullish<schema$3>;
  readonly gasRefund: nullish<schema$3>;
  readonly input: schema$2;
  readonly output: nullish<schema$2>;
  readonly error: nullish<Schema.String>;
  readonly revertReason: nullish<Schema.String>;
  readonly logs: nullish<Schema.$Array<logSchema>>;
}>;
export interface CallFrame extends Schema.Schema.Type<typeof own> {
  readonly calls?: ReadonlyArray<CallFrame>;
}
export interface Encoded extends Schema.Codec.Encoded<typeof own> {
  readonly calls?: ReadonlyArray<Encoded> | undefined;
}
export declare const schema: Schema.Codec<CallFrame, Encoded>;

// @ethect/core/rpc/Prestate
export declare const configSchema: Schema.Struct<{
  readonly disableCode: optional<Schema.Boolean>;
  readonly disableStorage: optional<Schema.Boolean>;
  readonly diffMode: optional<Schema.Literal<false>>;
}>;
export type Config = typeof configSchema.Type;
export declare const diffConfigSchema: Schema.Struct<{
  readonly disableCode: optional<Schema.Boolean>;
  readonly disableStorage: optional<Schema.Boolean>;
  readonly diffMode: Schema.Literal<true>;
}>;
export type DiffConfig = typeof diffConfigSchema.Type;
declare const accountFields: {
  balance: nullish<schema$3>;
  nonce: nullish<Schema.Union<readonly [numberSchema, Schema.Number]>>;
  code: nullish<schema$2>;
  codeHash: nullish<schema$1>;
  storage: nullish<Schema.Codec<{
    readonly [x: `0x${string}`]: `0x${string}`;
  }, {
    readonly [x: string]: string;
  }, never, never>>;
};
export interface accountSchema extends Schema.Struct<typeof accountFields> {
  readonly Type: Account;
}
export declare const accountSchema: accountSchema;
export interface Account extends Schema.Struct.Type<typeof accountFields> {}
export declare const schema: Schema.Codec<{
  readonly [x: `0x${string}`]: Account;
}, {
  readonly [x: string]: {
    readonly balance?: string | null | undefined;
    readonly nonce?: string | number | null | undefined;
    readonly code?: string | null | undefined;
    readonly codeHash?: string | null | undefined;
    readonly storage?: {
      readonly [x: string]: string;
    } | null | undefined;
  };
}, never, never>;
export type Prestate = typeof schema.Type;
export declare const diffSchema: Schema.Struct<{
  readonly pre: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
  readonly post: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
}>;
export type Diff = typeof diffSchema.Type;

// @ethect/core/rpc/StructLog
declare const configFields: {
  enableMemory: optional<Schema.Boolean>;
  disableStack: optional<Schema.Boolean>;
  disableStorage: optional<Schema.Boolean>;
  enableReturnData: optional<Schema.Boolean>;
  debug: optional<Schema.Boolean>;
  limit: optional<Schema.Number>;
};
export interface configSchema extends Schema.Struct<typeof configFields> {
  readonly Type: Config;
}
export declare const configSchema: configSchema;
export interface Config extends Schema.Struct.Type<typeof configFields> {}
declare const fields: {
  pc: Schema.Number;
  op: Schema.String;
  gas: Schema.Number;
  gasCost: Schema.Number;
  stateGasCost: nullish<Schema.Number>;
  stateGasReservoir: nullish<Schema.Number>;
  depth: Schema.Number;
  error: nullish<Schema.String>;
  refund: nullish<Schema.Number>;
  stack: nullish<Schema.$Array<schema$2>>;
  memory: nullish<Schema.$Array<Schema.decodeTo<schema$1, Schema.String, never, never>>>;
  returnData: nullish<schema$1>;
  storage: nullish<Schema.Codec<{
    readonly [x: `0x${string}`]: `0x${string}`;
  }, {
    readonly [x: string]: string;
  }, never, never>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: StructLog;
}
export declare const schema: schema;
export interface StructLog extends Schema.Struct.Type<typeof fields> {}
declare const traceFields: {
  gas: Schema.Number;
  regularGasUsed: nullish<Schema.Union<readonly [Schema.Number, numberSchema]>>;
  stateGasUsed: nullish<Schema.Union<readonly [Schema.Number, numberSchema]>>;
  gasRefund: nullish<Schema.Union<readonly [Schema.Number, numberSchema]>>;
  failed: Schema.Boolean;
  returnValue: Schema.decodeTo<schema$1, Schema.String, never, never>;
  structLogs: Schema.$Array<schema>;
};
export interface traceSchema extends Schema.Struct<typeof traceFields> {
  readonly Type: Trace;
}
export declare const traceSchema: traceSchema;
export interface Trace extends Schema.Struct.Type<typeof traceFields> {}

// @ethect/core/rpc/Trace
export declare const fourByteSchema: Schema.$Record<Schema.String, Schema.Number>;
export type FourByte = typeof fourByteSchema.Type;
export declare const blockSchema: <Result extends Codec>(result: Result) => Schema.$Array<Schema.Union<readonly [Schema.Struct<{
  readonly txHash: schema;
  readonly result: Result;
}>, Schema.Struct<{
  readonly txHash: schema;
  readonly error: Schema.String;
}>]>>;
export interface Tracer {
  readonly options: {
    readonly [name: string]: Codec;
  };
  readonly execution: Codec;
  readonly block: Codec;
}
export declare const tracers: readonly [{
  options: {
    enableMemory: optional<Schema.Boolean>;
    disableStack: optional<Schema.Boolean>;
    disableStorage: optional<Schema.Boolean>;
    enableReturnData: optional<Schema.Boolean>;
    debug: optional<Schema.Boolean>;
    limit: optional<Schema.Number>;
    tracer: optional<Schema.Never>;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: traceSchema;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: traceSchema;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}, {
  options: {
    tracer: Schema.Literal<"callTracer">;
    tracerConfig: optional<configSchema>;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: Schema.Codec<CallFrame, Encoded, never, never>;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: Schema.Codec<CallFrame, Encoded, never, never>;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}, {
  options: {
    tracer: Schema.Literal<"prestateTracer">;
    tracerConfig: Schema.Struct<{
      readonly disableCode: optional<Schema.Boolean>;
      readonly disableStorage: optional<Schema.Boolean>;
      readonly diffMode: Schema.Literal<true>;
    }>;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: Schema.Struct<{
    readonly pre: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
    readonly post: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
  }>;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: Schema.Struct<{
      readonly pre: Schema.Codec<{
        readonly [x: `0x${string}`]: Account;
      }, {
        readonly [x: string]: {
          readonly balance?: string | null | undefined;
          readonly nonce?: string | number | null | undefined;
          readonly code?: string | null | undefined;
          readonly codeHash?: string | null | undefined;
          readonly storage?: {
            readonly [x: string]: string;
          } | null | undefined;
        };
      }, never, never>;
      readonly post: Schema.Codec<{
        readonly [x: `0x${string}`]: Account;
      }, {
        readonly [x: string]: {
          readonly balance?: string | null | undefined;
          readonly nonce?: string | number | null | undefined;
          readonly code?: string | null | undefined;
          readonly codeHash?: string | null | undefined;
          readonly storage?: {
            readonly [x: string]: string;
          } | null | undefined;
        };
      }, never, never>;
    }>;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}, {
  options: {
    tracer: Schema.Literal<"prestateTracer">;
    tracerConfig: optional<Schema.Struct<{
      readonly disableCode: optional<Schema.Boolean>;
      readonly disableStorage: optional<Schema.Boolean>;
      readonly diffMode: optional<Schema.Literal<false>>;
    }>>;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: Schema.Codec<{
    readonly [x: `0x${string}`]: Account;
  }, {
    readonly [x: string]: {
      readonly balance?: string | null | undefined;
      readonly nonce?: string | number | null | undefined;
      readonly code?: string | null | undefined;
      readonly codeHash?: string | null | undefined;
      readonly storage?: {
        readonly [x: string]: string;
      } | null | undefined;
    };
  }, never, never>;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: Schema.Codec<{
      readonly [x: `0x${string}`]: Account;
    }, {
      readonly [x: string]: {
        readonly balance?: string | null | undefined;
        readonly nonce?: string | number | null | undefined;
        readonly code?: string | null | undefined;
        readonly codeHash?: string | null | undefined;
        readonly storage?: {
          readonly [x: string]: string;
        } | null | undefined;
      };
    }, never, never>;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}, {
  options: {
    tracer: Schema.Literal<"4byteTracer">;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: Schema.$Record<Schema.String, Schema.Number>;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: Schema.$Record<Schema.String, Schema.Number>;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}, {
  options: {
    tracer: Schema.Literal<"noopTracer">;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: Schema.$Record<Schema.String, Schema.Never>;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: Schema.$Record<Schema.String, Schema.Never>;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}, {
  options: {
    tracer: Schema.String;
    tracerConfig: optional<Schema.Unknown>;
  } & {
    timeout: optional<Schema.String>;
    reexec: optional<Schema.Number>;
  };
  execution: Schema.Unknown;
  block: Schema.$Array<Schema.Union<readonly [Schema.Struct<{
    readonly txHash: schema;
    readonly result: Schema.Unknown;
  }>, Schema.Struct<{
    readonly txHash: schema;
    readonly error: Schema.String;
  }>]>>;
}];

// @ethect/core/rpc/Calls
declare const callFields: {
  to: optional<wireSchema>;
  data: optional<schema$1>;
  value: optional<schema$2>;
  capabilities: optional<Schema.$Record<Schema.String, Schema.StructWithRest<Schema.Struct<{
    readonly optional: optional<Schema.Boolean>;
  }>, readonly [Schema.$Record<Schema.String, Schema.Unknown>]>>>;
};
export interface callSchema extends Schema.Struct<typeof callFields> {
  readonly Type: Call;
}
export declare const callSchema: callSchema;
export interface Call extends Schema.Struct.Type<typeof callFields> {}
declare const fields: {
  version: Schema.Literal<"2.0.0">;
  id: optional<Schema.String>;
  from: optional<wireSchema>;
  chainId: numberSchema;
  atomicRequired: Schema.Boolean;
  calls: Schema.$Array<callSchema>;
  capabilities: optional<Schema.$Record<Schema.String, Schema.StructWithRest<Schema.Struct<{
    readonly optional: optional<Schema.Boolean>;
  }>, readonly [Schema.$Record<Schema.String, Schema.Unknown>]>>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Calls;
}
export declare const schema: schema;
export interface Calls extends Schema.Struct.Type<typeof fields> {}
export declare const resultSchema: Schema.Union<readonly [Schema.Struct<{
  readonly id: Schema.String;
  readonly capabilities: Schema.optionalKey<Schema.middlewareDecoding<Schema.decodeTo<Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>, Schema.$Record<Schema.String, Schema.Unknown>, never, never>, never>>;
}>, Schema.decodeTo<Schema.Struct<{
  readonly id: Schema.String;
  readonly capabilities: Schema.optionalKey<Schema.middlewareDecoding<Schema.decodeTo<Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>, Schema.$Record<Schema.String, Schema.Unknown>, never, never>, never>>;
}>, Schema.String, never, never>]>;
export type Result = typeof resultSchema.Type;

// @ethect/core/rpc/CallsStatus
declare const receiptFields: {
  logs: Schema.$Array<Schema.Struct<{
    readonly address: wireSchema;
    readonly data: schema$1;
    readonly topics: Schema.$Array<schema$2>;
  }>>;
  status: Schema.Codec<"reverted" | "success", string, never, never>;
  blockHash: schema$2;
  blockNumber: Schema.Union<readonly [schema$3, Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>]>;
  gasUsed: Schema.Union<readonly [schema$3, Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>]>;
  transactionHash: schema$2;
};
export interface receiptSchema extends Schema.Struct<typeof receiptFields> {
  readonly Type: Receipt;
}
export declare const receiptSchema: receiptSchema;
export interface Receipt extends Schema.Struct.Type<typeof receiptFields> {}
declare const fields: {
  version: Schema.optionalKey<Schema.middlewareDecoding<Schema.String, never>>;
  id: Schema.optionalKey<Schema.middlewareDecoding<Schema.String, never>>;
  chainId: Schema.optionalKey<Schema.middlewareDecoding<numberSchema, never>>;
  status: Schema.decodeTo<Schema.Number, Schema.Union<readonly [Schema.Number, Schema.Literals<readonly ["PENDING", "CONFIRMED"]>]>, never, never>;
  atomic: Schema.optionalKey<Schema.middlewareDecoding<Schema.Boolean, never>>;
  receipts: Schema.decodeTo<Schema.$Array<receiptSchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<receiptSchema>>>>, never, never>;
  capabilities: Schema.optionalKey<Schema.middlewareDecoding<Schema.decodeTo<Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>, Schema.$Record<Schema.String, Schema.Unknown>, never, never>, never>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: CallsStatus;
}
export declare const schema: schema;
export interface CallsStatus extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/ExecutionPermission
declare const permissionFields: {
  type: Schema.String;
  isAdjustmentAllowed: Schema.Boolean;
  data: Schema.$Record<Schema.String, Schema.Unknown>;
};
export interface permissionSchema extends Schema.Struct<typeof permissionFields> {
  readonly Type: Permission;
}
export declare const permissionSchema: permissionSchema;
export interface Permission extends Schema.Struct.Type<typeof permissionFields> {}
declare const ruleFields: {
  type: Schema.String;
  data: Schema.$Record<Schema.String, Schema.Unknown>;
};
export interface ruleSchema extends Schema.Struct<typeof ruleFields> {
  readonly Type: Rule;
}
export declare const ruleSchema: ruleSchema;
export interface Rule extends Schema.Struct.Type<typeof ruleFields> {}
declare const expiryFields: {
  type: Schema.Literal<"expiry">;
  data: Schema.Struct<{
    readonly timestamp: Schema.Number;
  }>;
};
export interface expirySchema extends Schema.Struct<typeof expiryFields> {
  readonly Type: Expiry;
}
export declare const expirySchema: expirySchema;
export interface Expiry extends Schema.Struct.Type<typeof expiryFields> {}
declare const requestFields: {
  chainId: numberSchema;
  from: optional<wireSchema>;
  to: wireSchema;
  permission: permissionSchema;
  rules: optional<Schema.$Array<ruleSchema>>;
};
export interface requestSchema extends Schema.Struct<typeof requestFields> {
  readonly Type: Request;
}
export declare const requestSchema: requestSchema;
export interface Request extends Schema.Struct.Type<typeof requestFields> {}
declare const fields: {
  chainId: numberSchema;
  from: optional<wireSchema>;
  to: wireSchema;
  permission: permissionSchema;
  rules: nullish<Schema.$Array<ruleSchema>>;
  context: schema$1;
  dependencies: Schema.$Array<Schema.Struct<{
    readonly factory: wireSchema;
    readonly factoryData: schema$1;
  }>>;
  delegationManager: wireSchema;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: ExecutionPermission;
}
export declare const schema: schema;
export interface ExecutionPermission extends Schema.Struct.Type<typeof fields> {}
export declare const supportedSchema: Schema.$Record<Schema.String, Schema.Struct<{
  readonly chainIds: Schema.$Array<numberSchema>;
  readonly ruleTypes: Schema.$Array<Schema.String>;
}>>;
export type Supported = typeof supportedSchema.Type;

// @ethect/core/rpc/Permission
export declare const caveatSchema: Schema.Struct<{
  readonly type: Schema.String;
  readonly value: Schema.Unknown;
}>;
export type Caveat = typeof caveatSchema.Type;
declare const fields: {
  parentCapability: Schema.String;
  invoker: optional<Schema.String>;
  caveats: optional<Schema.$Array<Schema.Struct<{
    readonly type: Schema.String;
    readonly value: Schema.Unknown;
  }>>>;
  id: optional<Schema.String>;
  date: optional<Schema.Number>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Permission;
}
export declare const schema: schema;
export interface Permission extends Schema.Struct.Type<typeof fields> {}
export declare const requestSchema: Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>;
export type Request = typeof requestSchema.Type;

// @ethect/core/rpc/PermissionGrant
declare const permissionFields: {
  type: Schema.String;
  data: Schema.Unknown;
  policies: Schema.$Array<Schema.Struct<{
    readonly type: Schema.String;
    readonly data: Schema.Unknown;
  }>>;
  required: optional<Schema.Boolean>;
};
export interface permissionSchema extends Schema.Struct<typeof permissionFields> {
  readonly Type: Permission;
}
export declare const permissionSchema: permissionSchema;
export interface Permission extends Schema.Struct.Type<typeof permissionFields> {}
declare const payloadFields: {
  expiry: Schema.Number;
  permissions: Schema.$Array<permissionSchema>;
  signer: optional<Schema.Struct<{
    readonly type: Schema.String;
    readonly data: optional<Schema.Unknown>;
  }>>;
};
export interface payloadSchema extends Schema.Struct<typeof payloadFields> {
  readonly Type: Payload;
}
export declare const payloadSchema: payloadSchema;
export interface Payload extends Schema.Struct.Type<typeof payloadFields> {}
declare const fields: {
  expiry: Schema.Number;
  grantedPermissions: Schema.$Array<permissionSchema>;
  permissionsContext: Schema.String;
  factory: optional<wireSchema>;
  factoryData: optional<Schema.String>;
  signerData: optional<Schema.Struct<{
    readonly userOpBuilder: optional<wireSchema>;
    readonly submitToAddress: optional<wireSchema>;
  }>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: PermissionGrant;
}
export declare const schema: schema;
export interface PermissionGrant extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/SubAccount
declare const keyFields: {
  publicKey: schema$1;
  type: Schema.Literals<readonly ["address", "p256", "webcrypto-p256", "webauthn-p256"]>;
};
export interface keySchema extends Schema.Struct<typeof keyFields> {
  readonly Type: Key;
}
export declare const keySchema: keySchema;
export interface Key extends Schema.Struct.Type<typeof keyFields> {}
export declare const payloadSchema: Schema.Union<readonly [Schema.Struct<{
  readonly type: Schema.Literal<"create">;
  readonly keys: optional<Schema.$Array<keySchema>>;
}>, Schema.Struct<{
  readonly type: Schema.Literal<"deployed">;
  readonly address: wireSchema;
  readonly chainId: optional<numberSchema>;
}>, Schema.Struct<{
  readonly type: Schema.Literal<"undeployed">;
  readonly address: wireSchema;
  readonly chainId: optional<numberSchema>;
  readonly factory: wireSchema;
  readonly factoryData: schema$1;
}>]>;
export type Payload = typeof payloadSchema.Type;
declare const fields: {
  address: wireSchema;
  factory: optional<wireSchema>;
  factoryData: optional<schema$1>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: SubAccount;
}
export declare const schema: schema;
export interface SubAccount extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/WalletAsset
declare const filterFields: {
  account: wireSchema;
  assetFilter: optional<Schema.Codec<{
    readonly [x: number]: readonly {
      readonly address: "native" | Address;
      readonly type: string;
    }[];
  }, {
    readonly [x: string]: readonly {
      readonly address: string;
      readonly type: string;
    }[];
  }, never, never>>;
  assetTypeFilter: optional<Schema.$Array<Schema.String>>;
  chainFilter: optional<Schema.$Array<numberSchema>>;
};
export interface filterSchema extends Schema.Struct<typeof filterFields> {
  readonly Type: Filter;
}
export declare const filterSchema: filterSchema;
export interface Filter extends Schema.Struct.Type<typeof filterFields> {}
declare const fields: {
  address: Schema.Union<readonly [Schema.Literal<"native">, wireSchema]>;
  balance: schema$1;
  type: Schema.String;
  metadata: optional<Schema.Unknown>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: WalletAsset;
}
export declare const schema: schema;
export interface WalletAsset extends Schema.Struct.Type<typeof fields> {}
export declare const byChainSchema: Schema.Codec<{
  readonly [x: number]: readonly WalletAsset[];
}, {
  readonly [x: string]: readonly {
    readonly address: string;
    readonly balance: string;
    readonly type: string;
    readonly metadata?: unknown;
  }[];
}, never, never>;
export type ByChain = typeof byChainSchema.Type;

// @ethect/core/rpc/WalletCapabilities
export declare const schema: Schema.$Record<Schema.String, Schema.$Record<Schema.String, Schema.Unknown>>;
export type WalletCapabilities = typeof schema.Type;
export declare const requestSchema: Schema.$Record<Schema.String, Schema.StructWithRest<Schema.Struct<{
  readonly optional: optional<Schema.Boolean>;
}>, readonly [Schema.$Record<Schema.String, Schema.Unknown>]>>;
export type Request = typeof requestSchema.Type;
export type Asked = {
  readonly paymasterService?: {
    readonly url: string;
    readonly context?: {
      readonly [key: string]: unknown;
    };
    readonly optional?: boolean;
  };
  readonly dataSuffix?: {
    readonly value: Hex;
    readonly optional?: boolean;
  };
  readonly [name: string]: {
    readonly optional?: boolean;
    readonly [key: string]: unknown;
  } | undefined;
};
export declare const byChainSchema: Schema.Codec<{
  readonly [x: number]: {
    readonly [x: string]: {
      readonly [x: string]: unknown;
    };
  };
}, {
  readonly [x: string]: {
    readonly [x: string]: {
      readonly [x: string]: unknown;
    };
  };
}, never, never>;
export type ByChain = typeof byChainSchema.Type;

// @ethect/core/rpc/WalletChain
declare const fields: {
  chainId: numberSchema;
  chainName: optional<Schema.String>;
  nativeCurrency: optional<Schema.Struct<{
    readonly name: Schema.String;
    readonly symbol: Schema.String;
    readonly decimals: Schema.Number;
  }>>;
  rpcUrls: optional<Schema.$Array<Schema.String>>;
  blockExplorerUrls: optional<Schema.$Array<Schema.String>>;
  iconUrls: optional<Schema.$Array<Schema.String>>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: WalletChain;
}
export declare const schema: schema;
export interface WalletChain extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/rpc/WatchAsset
declare const fields: {
  type: Schema.String;
  options: Schema.Struct<{
    readonly address: Schema.compose<wireSchema, Schema.flip<Schema.decodeTo<Schema.brand<Schema.refine<`0x${string}`, Schema.String>, "ChecksumAddress">, Schema.compose<wireSchema, Schema.refine<`0x${string}`, Schema.String>>, never, never>>>;
    readonly chainId: optional<Schema.Number>;
    readonly symbol: optional<Schema.String>;
    readonly decimals: optional<Schema.Number>;
    readonly image: optional<Schema.String>;
    readonly tokenId: optional<Schema.String>;
  }>;
};
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: WatchAsset;
}
export declare const schema: schema;
export interface WatchAsset extends Schema.Struct.Type<typeof fields> {}

// @ethect/core/safe
export * as Safe from "./safe/Safe.mjs";
export * as SafeApp from "./safe/SafeApp.mjs";
export * as SafeQueue from "./safe/SafeQueue.mjs";

// @ethect/core/safe/Safe
export interface Info {
  readonly address: Address;
  readonly chainId: number;
  readonly version?: string;
  readonly owners: ReadonlyArray<Address>;
  readonly threshold: number;
  readonly nonce: number;
  readonly modules: ReadonlyArray<Address>;
  readonly guard?: Address;
  readonly fallbackHandler?: Address;
}
export interface Progress {
  readonly safeTxHash: Hash;
  readonly nonce: number;
  readonly required: number;
  readonly confirmedBy: ReadonlyArray<Address>;
  readonly notYet: ReadonlyArray<Address>;
}
export type Status =
(Progress & {
  readonly _tag: "Confirming";
}) |
(Progress & {
  readonly _tag: "Confirmed";
}) |
(Progress & {
  readonly _tag: "NonceUsed";
}) |
(Progress & {
  readonly _tag: "Executed";
  readonly hash: Hash;
}) |
(Progress & {
  readonly _tag: "Failed";
  readonly hash: Hash;
}) |
(Progress & {
  readonly _tag: "Replaced";
});
export interface Missing extends Progress {
  readonly _tag: "Missing";
}
export interface Action {
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
  readonly operation: "call" | "delegatecall";
}
export interface Fields extends Action {
  readonly safeTxGas: bigint;
  readonly baseGas: bigint;
  readonly gasPrice: bigint;
  readonly gasToken: Address;
  readonly refundReceiver: Address;
  readonly nonce: number;
}
export interface Confirmation {
  readonly owner: Address;
  readonly signature: Hex;
  readonly contract?: boolean;
}
export interface Transaction {
  readonly safe: Address;
  readonly chainId: number;
  readonly safeTxHash: Hash;
  readonly fields: Fields;
  readonly calls: ReadonlyArray<Action>;
  readonly confirmations: ReadonlyArray<Confirmation>;
  readonly since: {
    readonly block: bigint;
    readonly nonce: number;
  };
  readonly note?: string;
  readonly origin?: Origin;
  readonly proposedBy?: Address;
  readonly proposedAt?: DateTime.Utc;
}
export declare const prepare: <const Calls extends ReadonlyArray<Sendable>>(safe: Address, calls: Calls, options?: {
  readonly nonce?: number;
  readonly note?: string;
}) => Effect.Effect<Transaction, (Calls[number] extends (infer C) ? C extends {
  readonly data: Data<any, any, any, infer F>;
} ? F : never : never) | AbiError | SafeError | TxUnsupported | Error, Reader | Transport>;
export declare const rejection: (transaction: Transaction) => Effect.Effect<Transaction, SafeError>;
export type Token = {
  readonly address: Address;
  readonly symbol: string;
  readonly decimals: number;
};
export declare const describe: <const Known extends ReadonlyArray<object> = readonly []>(transaction: Pick<Transaction, "safe" | "calls" | "fields">, contracts?: Known, options?: {
  readonly tokens?: ReadonlyArray<Token>;
}) => ReadonlyArray<Described<Known[number] | Bound<typeof Contract>>>;
export interface Refund {
  readonly _tag: "Refund";
  readonly text: string;
  readonly atMost: bigint;
  readonly token?: Address;
  readonly to?: Address;
}
export type Described<Known> = (Action & {
  readonly _tag: "Call";
  readonly text: string;
  readonly name?: undefined;
  readonly args?: undefined;
}) | (Action & {
  readonly _tag: "Delegatecall";
  readonly text: string;
  readonly name?: undefined;
  readonly args?: undefined;
}) | Refund | (Known extends unknown ? { [K in keyof Known & string]: Known[K] extends ((...args: infer Args) => Call<any, any, any>) ? Extract<keyof Known, `${K}(${string}`> extends never ? Action & {
  readonly _tag: "Call";
  readonly text: string;
  readonly name: K;
  readonly args: Readonly<Args>;
} : never : never; }[keyof Known & string] : never);
export declare const info: (safe: Address) => Effect.Effect<Info, SafeError | Error, Reader | Transport>;
export declare const sign: (transaction: Transaction, options?: {
  readonly owner?: Address;
  readonly refund?: boolean;
}) => Effect.Effect<Transaction, SafeError | SignerRejected | SignerError | TransportUnknownChain | Error, Signer | Reader | Transport>;
export type Proposed = Handle & {
  readonly queued: Queued;
};
export declare const propose: (transaction: Transaction) => Effect.Effect<Proposed, SafeError | SafeQueueError, SafeQueue>;
export declare const get: (safe: Address, safeTxHash: Hash) => Effect.Effect<Transaction, SafeError | SafeQueueError | Error, SafeQueue | Reader | Transport>;
export declare const waiting: (safe: Address) => Effect.Effect<ReadonlyArray<Transaction>, SafeError | SafeQueueError | Error, SafeQueue | Reader | Transport>;
export declare const nextNonce: (safe: Address) => Effect.Effect<number, SafeError | SafeQueueError | Error, SafeQueue | Reader | Transport>;
export declare const execute: (transaction: Transaction, options?: {
  readonly from?: Address;
  readonly approve?: boolean;
  readonly refund?: boolean;
}) => Effect.Effect<Pending, SafeError | Reverted<never> | TxUnsupported | TxNoContract | TxPartial | TxLost | SignerRejected | SignerError | AbiError | TransportUnknownChain | Error, Sender | Reader | Transport>;
export interface Submitted {
  readonly safe: Address;
  readonly chainId: number;
  readonly safeTxHash: Hash;
  readonly nonce?: number;
  readonly since: {
    readonly block: bigint;
    readonly nonce: number;
  };
  readonly execution?: Pending;
  readonly signedBy?: Address;
}
export declare const submitted: (pending: Pending) => Option.Option<Submitted>;
export declare const status: (transaction: Pending | Transaction) => Effect.Effect<Status | Missing, SafeError | SafeQueueError | TransportUnknownChain | Error, SafeQueue | Reader | Transport>;
export declare const changes: (transaction: Pending | Transaction, options?: {
  readonly interval?: Duration.Input;
}) => Stream.Stream<Status | Missing, SafeError | SafeQueueError | TransportUnknownChain | Error, SafeQueue | Reader | Transport>;
export interface SignerOptions {
  readonly owner?: Address;
}
export declare const signer: (safe: Address, options?: SignerOptions) => Layer.Layer<Signer | Sender, never, Signer | Sender | SafeQueue | Reader | Transport>;
export declare const proposer: (safe: Address, options?: SignerOptions) => Layer.Layer<Signer | Sender, never, Signer | SafeQueue | Reader | Transport>;
export declare const hash: (transaction: Pick<Transaction, "safe" | "chainId" | "fields">) => Effect.Effect<Hash, SafeError>;
export declare const typedData: (transaction: Pick<Transaction, "safe" | "chainId" | "fields">) => TypedData;
export declare const messageTypedData: (message: {
  readonly safe: Address;
  readonly chainId: number;
  readonly digest: Hash;
}) => TypedData;
export declare const pack: (confirmations: ReadonlyArray<Confirmation>) => Effect.Effect<Hex, SafeError>;
export declare const previous: (list: ReadonlyArray<Address>, address: Address) => Effect.Effect<Address, SafeError>;
export declare const toJson: (transaction: Transaction) => string;
export declare const fromJson: (text: string) => Effect.Effect<Transaction, SafeError>;
export interface Setup {
  readonly owners: ReadonlyArray<Address>;
  readonly threshold: number;
  readonly salt?: bigint;
  readonly version?: "1.4.1" | "1.5.0";
  readonly fallbackHandler?: Address;
  readonly init?: {
    readonly to: Address;
    readonly data: Hex;
  };
}
export declare const predict: (setup: Setup) => Effect.Effect<Address, SafeError>;
export declare const deploy: (setup: Setup) => Effect.Effect<Write<Address>, SafeError>;
export { Contract, SafeError as Error };

// @ethect/core/safe/SafeApp
export interface Options {
  readonly origins?: ReadonlyArray<`https://${string}` | `http://${string}`>;
  readonly timeout?: Duration.Input;
}
export declare const layer: (options?: Options) => Layer.Layer<SafeApp>;
export interface Info extends Info$1 {
  readonly readOnly: boolean;
}
export declare const info: Effect.Effect<Info, SafeAppError, SafeApp>;
export interface Balance {
  readonly token?: Address;
  readonly name: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly logo?: string;
  readonly amount: bigint;
  readonly worth: string;
}
export declare const balances: (options?: {
  readonly currency?: string;
}) => Effect.Effect<ReadonlyArray<Balance>, SafeAppError, SafeApp>;
export declare const status: (pending: Pending) => Effect.Effect<Status, SafeAppError, SafeApp>;
export declare const changes: (pending: Pending, options?: {
  readonly interval?: Duration.Input;
}) => Stream.Stream<Status, SafeAppError, SafeApp>;
export declare const signedMessage: (message: string) => Effect.Effect<Option.Option<Hex>, SafeAppError, SafeApp>;
export declare const signedTypedData: (data: TypedData) => Effect.Effect<Option.Option<Hex>, SafeAppError, SafeApp>;
export { type Around, SafeAppError as Error, SafeApp, id, wallets };

// @ethect/core/safe/SafeQueue
export interface Origin {
  readonly name: string;
  readonly url?: string;
}
export interface Entry {
  readonly safe: Address;
  readonly chainId: number;
  readonly safeTxHash: Hash;
  readonly fields: Fields;
  readonly confirmations: ReadonlyArray<Confirmation>;
  readonly note?: string;
  readonly origin?: Origin;
  readonly proposedBy?: Address;
  readonly proposedAt?: DateTime.Utc;
}
export type Queued = "Added" | "Signed" | "Unchanged" | "Unknown";
export interface HostedOptions {
  readonly apiKey?: Redacted.Redacted<string>;
  readonly origin?: Origin;
}
export interface AtOptions {
  readonly headers?: Readonly<Record<string, string | Redacted.Redacted<string>>>;
  readonly origin?: Origin;
}
export declare const hosted: (options?: HostedOptions) => Layer.Layer<SafeQueue, never, HttpClient.HttpClient>;
export declare const at: (url: string | Redacted.Redacted<string>, options?: AtOptions) => Layer.Layer<SafeQueue, never, HttpClient.HttpClient>;
export declare const memory: Layer.Layer<SafeQueue>;
export declare const stored: Layer.Layer<SafeQueue, never, KeyValueStore.KeyValueStore>;
export { SafeQueueError as Error, SafeQueue };

// @ethect/core/SignOnly
export interface Account {
  readonly address: Address;
  readonly signMessage: (message: Hex) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex, SignerRejected | SignerError>;
}
export declare const privateKey: (key: Redacted.Redacted<string>) => Layer.Layer<Signer | Authorizer | Digests, SignerError>;
export declare const privateKeyConfig: (config: Config.Config<Redacted.Redacted<string>>) => Layer.Layer<Signer | Authorizer | Digests, SignerError>;
export declare const fromSign: (signer: DigestAccount) => Layer.Layer<Signer | Authorizer | Digests>;
export declare const make: {
  (account: Omit<AuthorizingAccount, "signTransaction">): Layer.Layer<Signer | Authorizer>;
  (account: Account): Layer.Layer<Signer>;
};
export declare const wallet: (provider: Provider, options?: {
  readonly onWrongChain?: "switch" | "fail";
}) => Layer.Layer<Signer>;
export declare const connected: (options?: {
  readonly onWrongChain?: "switch" | "fail";
}) => Layer.Layer<Signer, never, Connection>;
export declare const page: <E = never, R = never>(options: {
  readonly wallets: Layer.Layer<Wallets, E, R>;
  readonly remember?: boolean | CookieOptions;
  readonly reconnectTimeout?: Duration.Input;
  readonly onWrongChain?: "switch" | "fail";
}) => Layer.Layer<Signer | Connection | Wallets, E, R>;

// @ethect/core/Signer
export interface Capabilities {
  readonly atomic: "supported" | "ready" | "unsupported";
  readonly unattended: boolean;
  readonly creates?: false;
  readonly all: Readonly<Record<string, unknown>>;
}
export interface TypedData {
  readonly domain: Readonly<Record<string, unknown>>;
  readonly types: Readonly<Record<string, ReadonlyArray<{
    readonly name: string;
    readonly type: string;
  }>>>;
  readonly primaryType: string;
  readonly message: Readonly<Record<string, unknown>>;
}
export interface Signed {
  readonly raw: Hex;
  readonly hash: Hash;
  readonly nonce: number;
  readonly from: Address;
  readonly chainId: number;
}
export interface Unsigned extends Encoded, Omit<Fields, "nonce" | "gas"> {
  readonly chainId: number;
  readonly nonce: number;
  readonly gas: bigint;
}
export interface Account {
  readonly address: Address;
  readonly signTransaction: (transaction: Unsigned) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signMessage: (message: Hex) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex, SignerRejected | SignerError>;
}
export interface UnsignedAuthorization {
  readonly chainId: number;
  readonly address: Address;
  readonly nonce: number;
}
export interface AuthorizingAccount extends Account {
  readonly signAuthorization: (authorization: UnsignedAuthorization) => Effect.Effect<Hex, SignerRejected | SignerError>;
}
export interface Nonces {
  readonly use: <A, E, R>(account: Address, chainId: number, count: number, send: (nonce: number) => Effect.Effect<A, E, R>) => Effect.Effect<A, unknown, R | Transport>;
}
export interface BuiltInNonces extends Nonces {
  readonly use: <A, E, R>(account: Address, chainId: number, count: number, send: (nonce: number) => Effect.Effect<A, E, R>) => Effect.Effect<A, E | Error, R | Transport>;
}
export declare const Nonces: typeof Nonces$1;
export interface LocalOptions {
  readonly nonces?: Nonces;
}
export interface DigestAccount {
  readonly address: Address;
  readonly sign: (digest: Hex) => Effect.Effect<Hex, SignerError>;
}
export interface WalletOptions {
  readonly onWrongChain?: "switch" | "fail";
  readonly capabilitiesTimeout?: Duration.Input;
}
export declare const accounts: Effect.Effect<ReadonlyArray<Address>, SignerError, Signer>;
export { Authorizer, Digests, SignerError as Error, Estimate_d_exports as Estimate, SignerRejected as Rejected, Sender, Signer, address, all, capabilities, connected, fromSign, generatePrivateKey, make, privateKey, privateKeyConfig, signAuthorization, signMessage, signTransaction, signTypedData, wallet };

// @ethect/core/TypedData
export type TypedData = TypedData$1;
export interface Domain {
  readonly name?: string;
  readonly version?: string;
  readonly chainId?: number | bigint;
  readonly verifyingContract?: Address;
  readonly salt?: Hex;
}
export interface Struct<A> extends Reference<A> {
  (data: {
    readonly domain: Domain;
    readonly message: NoInfer<A>;
  }): TypedData$1;
  readonly name: string;
  readonly hash: (message: NoInfer<A>) => Effect.Effect<Hash, TypedDataError>;
  readonly encodedType: Effect.Effect<string, TypedDataError>;
  readonly typeHash: Effect.Effect<Hash, TypedDataError>;
}
export declare const make: <const F extends {
  readonly [name: string]: Type<any, never>;
}>(name: string, fields: F & Solidity<F>) => Struct<TypeOf<F>>;
export declare const separator: (domain: Domain) => Effect.Effect<Hash, TypedDataError>;
export { DomainError, TypedDataError as Error, domainOf };

// @ethect/core/siwe
export * as Siwe from "./siwe/Siwe.mjs";
export * as Recap from "./siwe/Recap.mjs";

// @ethect/core/siwe/Recap
export interface Recap {
  readonly att: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<Readonly<Record<string, Schema.Json>>>>>>>;
  readonly prf?: ReadonlyArray<string>;
}
export declare const encode: (recap: Recap) => Effect.Effect<string, RecapError>;
export declare const decode: (uri: string) => Effect.Effect<Recap, RecapError>;
export declare const statement: (recap: Recap, before?: string) => string;
export declare const fields: (recap: Recap, own?: Pick<Fields, "statement" | "resources">) => Effect.Effect<{
  readonly statement: string;
  readonly resources: ReadonlyArray<string>;
}, RecapError>;
export declare const of: (message: Pick<Fields, "statement" | "resources">) => Effect.Effect<Option.Option<Recap>, RecapError>;
export declare const merge: (self: Recap, that: Recap) => Recap;
export { RecapError as Error };

// @ethect/core/siwe/Siwe
export interface Fields {
  readonly domain: string;
  readonly address: Address;
  readonly uri: string;
  readonly chainId: number;
  readonly nonce: string;
  readonly statement?: string | undefined;
  readonly issuedAt?: DateTime.DateTime | undefined;
  readonly expirationTime?: DateTime.DateTime | undefined;
  readonly notBefore?: DateTime.DateTime | undefined;
  readonly requestId?: string | undefined;
  readonly resources?: ReadonlyArray<string> | undefined;
  readonly scheme?: string | undefined;
}
export interface Message extends Fields {
  readonly text: string;
  readonly version: "1";
  readonly issuedAt: DateTime.Utc;
  readonly expirationTime?: DateTime.Utc;
  readonly notBefore?: DateTime.Utc;
}
export type Failure = SiweMalformed | SignerRejected | SignerError;
export interface Expected {
  readonly domain: string;
  readonly uri?: string;
  readonly scheme?: string;
  readonly address?: Address;
  readonly chainId?: number;
  readonly statement?: string;
}
export { SiweMalformed as Malformed, Nonces, SiweNoncesError as NoncesError, SiweRefused as Refused, Signed, connect, make, nonce, parse, parseResult, signIn, verify };

// @ethect/core/Erc1155
export declare const balanceOf: Fn<"balanceOf", [owner: Address, id: bigint], bigint, never, "view", never>;
export declare const balanceOfBatch: Fn<"balanceOfBatch", [owners: readonly Address[], ids: readonly bigint[]], readonly bigint[], never, "view", never>;
export declare const setApprovalForAll: Fn<"setApprovalForAll", [operator: Address, approved: boolean], void, never, "nonpayable", never>;
export declare const isApprovedForAll: Fn<"isApprovedForAll", [owner: Address, operator: Address], boolean, never, "view", never>;
export declare const safeTransferFrom: Fn<"safeTransferFrom", [from: Address, to: Address, id: bigint, value: bigint, data: `0x${string}`], void, never, "nonpayable", never>;
export declare const safeBatchTransferFrom: Fn<"safeBatchTransferFrom", [from: Address, to: Address, ids: readonly bigint[], values: readonly bigint[], data: `0x${string}`], void, never, "nonpayable", never>;
export declare const supportsInterface: Fn<"supportsInterface", [interfaceId: `0x${string}`], boolean, never, "view", never>;
export declare const uri: Fn<"uri", [id: bigint], string, never, "view", never>;
export declare const TransferSingle: (new (value: {
  readonly operator: Address;
  readonly from: Address;
  readonly to: Address;
  readonly id: bigint;
  readonly value: bigint;
} & Emitted) => {
  readonly operator: Address;
  readonly from: Address;
  readonly to: Address;
  readonly id: bigint;
  readonly value: bigint;
} & Emitted & {
  readonly _tag: "TransferSingle";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly operator: Indexed<Address, never>;
    readonly from: Indexed<Address, never>;
    readonly to: Indexed<Address, never>;
  };
};
export declare const TransferBatch: (new (value: {
  readonly operator: Address;
  readonly from: Address;
  readonly to: Address;
  readonly ids: readonly bigint[];
  readonly values: readonly bigint[];
} & Emitted) => {
  readonly operator: Address;
  readonly from: Address;
  readonly to: Address;
  readonly ids: readonly bigint[];
  readonly values: readonly bigint[];
} & Emitted & {
  readonly _tag: "TransferBatch";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly operator: Indexed<Address, never>;
    readonly from: Indexed<Address, never>;
    readonly to: Indexed<Address, never>;
  };
};
export declare const ApprovalForAll: (new (value: {
  readonly owner: Address;
  readonly operator: Address;
  readonly approved: boolean;
} & Emitted) => {
  readonly owner: Address;
  readonly operator: Address;
  readonly approved: boolean;
} & Emitted & {
  readonly _tag: "ApprovalForAll";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly owner: Indexed<Address, never>;
    readonly operator: Indexed<Address, never>;
  };
};
export declare const URI: (new (value: {
  readonly value: string;
  readonly id: bigint;
} & Emitted) => {
  readonly value: string;
  readonly id: bigint;
} & Emitted & {
  readonly _tag: "URI";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly id: Indexed<bigint, never>;
  };
};
declare const definitions: {
  readonly balanceOf: Fn<"balanceOf", [owner: Address, id: bigint], bigint, never, "view", never>;
  readonly balanceOfBatch: Fn<"balanceOfBatch", [owners: readonly Address[], ids: readonly bigint[]], readonly bigint[], never, "view", never>;
  readonly setApprovalForAll: Fn<"setApprovalForAll", [operator: Address, approved: boolean], void, never, "nonpayable", never>;
  readonly isApprovedForAll: Fn<"isApprovedForAll", [owner: Address, operator: Address], boolean, never, "view", never>;
  readonly safeTransferFrom: Fn<"safeTransferFrom", [from: Address, to: Address, id: bigint, value: bigint, data: `0x${string}`], void, never, "nonpayable", never>;
  readonly safeBatchTransferFrom: Fn<"safeBatchTransferFrom", [from: Address, to: Address, ids: readonly bigint[], values: readonly bigint[], data: `0x${string}`], void, never, "nonpayable", never>;
  readonly supportsInterface: Fn<"supportsInterface", [interfaceId: `0x${string}`], boolean, never, "view", never>;
  readonly uri: Fn<"uri", [id: bigint], string, never, "view", never>;
  readonly TransferSingle: (new (value: {
    readonly operator: Address;
    readonly from: Address;
    readonly to: Address;
    readonly id: bigint;
    readonly value: bigint;
  } & Emitted) => {
    readonly operator: Address;
    readonly from: Address;
    readonly to: Address;
    readonly id: bigint;
    readonly value: bigint;
  } & Emitted & {
    readonly _tag: "TransferSingle";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly operator: Indexed<Address, never>;
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
    };
  };
  readonly TransferBatch: (new (value: {
    readonly operator: Address;
    readonly from: Address;
    readonly to: Address;
    readonly ids: readonly bigint[];
    readonly values: readonly bigint[];
  } & Emitted) => {
    readonly operator: Address;
    readonly from: Address;
    readonly to: Address;
    readonly ids: readonly bigint[];
    readonly values: readonly bigint[];
  } & Emitted & {
    readonly _tag: "TransferBatch";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly operator: Indexed<Address, never>;
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
    };
  };
  readonly ApprovalForAll: (new (value: {
    readonly owner: Address;
    readonly operator: Address;
    readonly approved: boolean;
  } & Emitted) => {
    readonly owner: Address;
    readonly operator: Address;
    readonly approved: boolean;
  } & Emitted & {
    readonly _tag: "ApprovalForAll";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly operator: Indexed<Address, never>;
    };
  };
  readonly URI: (new (value: {
    readonly value: string;
    readonly id: bigint;
  } & Emitted) => {
    readonly value: string;
    readonly id: bigint;
  } & Emitted & {
    readonly _tag: "URI";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly id: Indexed<bigint, never>;
    };
  };
};
export declare const Erc1155: At<typeof definitions>;

// @ethect/core/Erc165
export declare const supports: (contract: Address, interfaceId: Hex) => Effect.Effect<boolean, Error, Reader | Transport>;

// @ethect/core/Erc20
export declare const name: Fn<"name", readonly [], string, never, "view", never>;
export declare const symbol: Fn<"symbol", readonly [], string, never, "view", never>;
export declare const decimals: Fn<"decimals", readonly [], number, never, "view", never>;
export declare const totalSupply: Fn<"totalSupply", readonly [], bigint, never, "view", never>;
export declare const balanceOf: Fn<"balanceOf", [owner: Address], bigint, never, "view", never>;
export declare const allowance: Fn<"allowance", [owner: Address, spender: Address], bigint, never, "view", never>;
export declare const transfer: Fn<"transfer", [to: Address, value: bigint], boolean, never, "nonpayable", never>;
export declare const approve: Fn<"approve", [spender: Address, value: bigint], boolean, never, "nonpayable", never>;
export declare const transferFrom: Fn<"transferFrom", [from: Address, to: Address, value: bigint], boolean, never, "nonpayable", never>;
export declare const Transfer: (new (value: {
  readonly from: Address;
  readonly to: Address;
  readonly value: bigint;
} & Emitted) => {
  readonly from: Address;
  readonly to: Address;
  readonly value: bigint;
} & Emitted & {
  readonly _tag: "Transfer";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly from: Indexed<Address, never>;
    readonly to: Indexed<Address, never>;
  };
};
export declare const Approval: (new (value: {
  readonly owner: Address;
  readonly spender: Address;
  readonly value: bigint;
} & Emitted) => {
  readonly owner: Address;
  readonly spender: Address;
  readonly value: bigint;
} & Emitted & {
  readonly _tag: "Approval";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly owner: Indexed<Address, never>;
    readonly spender: Indexed<Address, never>;
  };
};
declare const definitions: {
  readonly name: Fn<"name", readonly [], string, never, "view", never>;
  readonly symbol: Fn<"symbol", readonly [], string, never, "view", never>;
  readonly decimals: Fn<"decimals", readonly [], number, never, "view", never>;
  readonly totalSupply: Fn<"totalSupply", readonly [], bigint, never, "view", never>;
  readonly balanceOf: Fn<"balanceOf", [owner: Address], bigint, never, "view", never>;
  readonly allowance: Fn<"allowance", [owner: Address, spender: Address], bigint, never, "view", never>;
  readonly transfer: Fn<"transfer", [to: Address, value: bigint], boolean, never, "nonpayable", never>;
  readonly approve: Fn<"approve", [spender: Address, value: bigint], boolean, never, "nonpayable", never>;
  readonly transferFrom: Fn<"transferFrom", [from: Address, to: Address, value: bigint], boolean, never, "nonpayable", never>;
  readonly Transfer: (new (value: {
    readonly from: Address;
    readonly to: Address;
    readonly value: bigint;
  } & Emitted) => {
    readonly from: Address;
    readonly to: Address;
    readonly value: bigint;
  } & Emitted & {
    readonly _tag: "Transfer";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
    };
  };
  readonly Approval: (new (value: {
    readonly owner: Address;
    readonly spender: Address;
    readonly value: bigint;
  } & Emitted) => {
    readonly owner: Address;
    readonly spender: Address;
    readonly value: bigint;
  } & Emitted & {
    readonly _tag: "Approval";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly spender: Indexed<Address, never>;
    };
  };
};
export declare const Erc20: At<typeof definitions>;

// @ethect/core/Erc4626
export declare const asset: Fn<"asset", readonly [], Address, never, "view", never>;
export declare const totalAssets: Fn<"totalAssets", readonly [], bigint, never, "view", never>;
export declare const convertToShares: Fn<"convertToShares", [assets: bigint], bigint, never, "view", never>;
export declare const convertToAssets: Fn<"convertToAssets", [shares: bigint], bigint, never, "view", never>;
export declare const maxDeposit: Fn<"maxDeposit", [receiver: Address], bigint, never, "view", never>;
export declare const previewDeposit: Fn<"previewDeposit", [assets: bigint], bigint, never, "view", never>;
export declare const deposit: Fn<"deposit", [assets: bigint, receiver: Address], bigint, never, "nonpayable", never>;
export declare const maxMint: Fn<"maxMint", [receiver: Address], bigint, never, "view", never>;
export declare const previewMint: Fn<"previewMint", [shares: bigint], bigint, never, "view", never>;
export declare const mint: Fn<"mint", [shares: bigint, receiver: Address], bigint, never, "nonpayable", never>;
export declare const maxWithdraw: Fn<"maxWithdraw", [owner: Address], bigint, never, "view", never>;
export declare const previewWithdraw: Fn<"previewWithdraw", [assets: bigint], bigint, never, "view", never>;
export declare const withdraw: Fn<"withdraw", [assets: bigint, receiver: Address, owner: Address], bigint, never, "nonpayable", never>;
export declare const maxRedeem: Fn<"maxRedeem", [owner: Address], bigint, never, "view", never>;
export declare const previewRedeem: Fn<"previewRedeem", [shares: bigint], bigint, never, "view", never>;
export declare const redeem: Fn<"redeem", [shares: bigint, receiver: Address, owner: Address], bigint, never, "nonpayable", never>;
export declare const Deposit: (new (value: {
  readonly sender: Address;
  readonly owner: Address;
  readonly assets: bigint;
  readonly shares: bigint;
} & Emitted) => {
  readonly sender: Address;
  readonly owner: Address;
  readonly assets: bigint;
  readonly shares: bigint;
} & Emitted & {
  readonly _tag: "Deposit";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly sender: Indexed<Address, never>;
    readonly owner: Indexed<Address, never>;
  };
};
export declare const Withdraw: (new (value: {
  readonly sender: Address;
  readonly receiver: Address;
  readonly owner: Address;
  readonly assets: bigint;
  readonly shares: bigint;
} & Emitted) => {
  readonly sender: Address;
  readonly receiver: Address;
  readonly owner: Address;
  readonly assets: bigint;
  readonly shares: bigint;
} & Emitted & {
  readonly _tag: "Withdraw";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly sender: Indexed<Address, never>;
    readonly receiver: Indexed<Address, never>;
    readonly owner: Indexed<Address, never>;
  };
};
declare const definitions: {
  readonly name: Fn<"name", readonly [], string, never, "view", never>;
  readonly symbol: Fn<"symbol", readonly [], string, never, "view", never>;
  readonly decimals: Fn<"decimals", readonly [], number, never, "view", never>;
  readonly totalSupply: Fn<"totalSupply", readonly [], bigint, never, "view", never>;
  readonly balanceOf: Fn<"balanceOf", [owner: Address], bigint, never, "view", never>;
  readonly allowance: Fn<"allowance", [owner: Address, spender: Address], bigint, never, "view", never>;
  readonly transfer: Fn<"transfer", [to: Address, value: bigint], boolean, never, "nonpayable", never>;
  readonly approve: Fn<"approve", [spender: Address, value: bigint], boolean, never, "nonpayable", never>;
  readonly transferFrom: Fn<"transferFrom", [from: Address, to: Address, value: bigint], boolean, never, "nonpayable", never>;
  readonly Transfer: (new (value: {
    readonly from: Address;
    readonly to: Address;
    readonly value: bigint;
  } & Emitted) => {
    readonly from: Address;
    readonly to: Address;
    readonly value: bigint;
  } & Emitted & {
    readonly _tag: "Transfer";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
    };
  };
  readonly Approval: (new (value: {
    readonly owner: Address;
    readonly spender: Address;
    readonly value: bigint;
  } & Emitted) => {
    readonly owner: Address;
    readonly spender: Address;
    readonly value: bigint;
  } & Emitted & {
    readonly _tag: "Approval";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly spender: Indexed<Address, never>;
    };
  };
  readonly asset: Fn<"asset", readonly [], Address, never, "view", never>;
  readonly totalAssets: Fn<"totalAssets", readonly [], bigint, never, "view", never>;
  readonly convertToShares: Fn<"convertToShares", [assets: bigint], bigint, never, "view", never>;
  readonly convertToAssets: Fn<"convertToAssets", [shares: bigint], bigint, never, "view", never>;
  readonly maxDeposit: Fn<"maxDeposit", [receiver: Address], bigint, never, "view", never>;
  readonly previewDeposit: Fn<"previewDeposit", [assets: bigint], bigint, never, "view", never>;
  readonly deposit: Fn<"deposit", [assets: bigint, receiver: Address], bigint, never, "nonpayable", never>;
  readonly maxMint: Fn<"maxMint", [receiver: Address], bigint, never, "view", never>;
  readonly previewMint: Fn<"previewMint", [shares: bigint], bigint, never, "view", never>;
  readonly mint: Fn<"mint", [shares: bigint, receiver: Address], bigint, never, "nonpayable", never>;
  readonly maxWithdraw: Fn<"maxWithdraw", [owner: Address], bigint, never, "view", never>;
  readonly previewWithdraw: Fn<"previewWithdraw", [assets: bigint], bigint, never, "view", never>;
  readonly withdraw: Fn<"withdraw", [assets: bigint, receiver: Address, owner: Address], bigint, never, "nonpayable", never>;
  readonly maxRedeem: Fn<"maxRedeem", [owner: Address], bigint, never, "view", never>;
  readonly previewRedeem: Fn<"previewRedeem", [shares: bigint], bigint, never, "view", never>;
  readonly redeem: Fn<"redeem", [shares: bigint, receiver: Address, owner: Address], bigint, never, "nonpayable", never>;
  readonly Deposit: (new (value: {
    readonly sender: Address;
    readonly owner: Address;
    readonly assets: bigint;
    readonly shares: bigint;
  } & Emitted) => {
    readonly sender: Address;
    readonly owner: Address;
    readonly assets: bigint;
    readonly shares: bigint;
  } & Emitted & {
    readonly _tag: "Deposit";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly sender: Indexed<Address, never>;
      readonly owner: Indexed<Address, never>;
    };
  };
  readonly Withdraw: (new (value: {
    readonly sender: Address;
    readonly receiver: Address;
    readonly owner: Address;
    readonly assets: bigint;
    readonly shares: bigint;
  } & Emitted) => {
    readonly sender: Address;
    readonly receiver: Address;
    readonly owner: Address;
    readonly assets: bigint;
    readonly shares: bigint;
  } & Emitted & {
    readonly _tag: "Withdraw";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly sender: Indexed<Address, never>;
      readonly receiver: Indexed<Address, never>;
      readonly owner: Indexed<Address, never>;
    };
  };
};
export declare const Erc4626: At<typeof definitions>;
export { Approval, Transfer, allowance, approve, balanceOf, decimals, name, symbol, totalSupply, transfer, transferFrom };

// @ethect/core/Erc6909
export declare const balanceOf: Fn<"balanceOf", [owner: Address, id: bigint], bigint, never, "view", never>;
export declare const allowance: Fn<"allowance", [owner: Address, spender: Address, id: bigint], bigint, never, "view", never>;
export declare const isOperator: Fn<"isOperator", [owner: Address, spender: Address], boolean, never, "view", never>;
export declare const transfer: Fn<"transfer", [receiver: Address, id: bigint, amount: bigint], boolean, never, "nonpayable", never>;
export declare const transferFrom: Fn<"transferFrom", [sender: Address, receiver: Address, id: bigint, amount: bigint], boolean, never, "nonpayable", never>;
export declare const approve: Fn<"approve", [spender: Address, id: bigint, amount: bigint], boolean, never, "nonpayable", never>;
export declare const setOperator: Fn<"setOperator", [spender: Address, approved: boolean], boolean, never, "nonpayable", never>;
export declare const supportsInterface: Fn<"supportsInterface", [interfaceId: `0x${string}`], boolean, never, "view", never>;
export declare const name: Fn<"name", [id: bigint], string, never, "view", never>;
export declare const symbol: Fn<"symbol", [id: bigint], string, never, "view", never>;
export declare const decimals: Fn<"decimals", [id: bigint], number, never, "view", never>;
export declare const contractURI: Fn<"contractURI", readonly [], string, never, "view", never>;
export declare const tokenURI: Fn<"tokenURI", [id: bigint], string, never, "view", never>;
export declare const totalSupply: Fn<"totalSupply", [id: bigint], bigint, never, "view", never>;
export declare const Transfer: (new (value: {
  readonly caller: Address;
  readonly sender: Address;
  readonly receiver: Address;
  readonly id: bigint;
  readonly amount: bigint;
} & Emitted) => {
  readonly caller: Address;
  readonly sender: Address;
  readonly receiver: Address;
  readonly id: bigint;
  readonly amount: bigint;
} & Emitted & {
  readonly _tag: "Transfer";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly sender: Indexed<Address, never>;
    readonly receiver: Indexed<Address, never>;
    readonly id: Indexed<bigint, never>;
  };
};
export declare const OperatorSet: (new (value: {
  readonly owner: Address;
  readonly spender: Address;
  readonly approved: boolean;
} & Emitted) => {
  readonly owner: Address;
  readonly spender: Address;
  readonly approved: boolean;
} & Emitted & {
  readonly _tag: "OperatorSet";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly owner: Indexed<Address, never>;
    readonly spender: Indexed<Address, never>;
  };
};
export declare const Approval: (new (value: {
  readonly owner: Address;
  readonly spender: Address;
  readonly id: bigint;
  readonly amount: bigint;
} & Emitted) => {
  readonly owner: Address;
  readonly spender: Address;
  readonly id: bigint;
  readonly amount: bigint;
} & Emitted & {
  readonly _tag: "Approval";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly owner: Indexed<Address, never>;
    readonly spender: Indexed<Address, never>;
    readonly id: Indexed<bigint, never>;
  };
};
declare const definitions: {
  readonly balanceOf: Fn<"balanceOf", [owner: Address, id: bigint], bigint, never, "view", never>;
  readonly allowance: Fn<"allowance", [owner: Address, spender: Address, id: bigint], bigint, never, "view", never>;
  readonly isOperator: Fn<"isOperator", [owner: Address, spender: Address], boolean, never, "view", never>;
  readonly transfer: Fn<"transfer", [receiver: Address, id: bigint, amount: bigint], boolean, never, "nonpayable", never>;
  readonly transferFrom: Fn<"transferFrom", [sender: Address, receiver: Address, id: bigint, amount: bigint], boolean, never, "nonpayable", never>;
  readonly approve: Fn<"approve", [spender: Address, id: bigint, amount: bigint], boolean, never, "nonpayable", never>;
  readonly setOperator: Fn<"setOperator", [spender: Address, approved: boolean], boolean, never, "nonpayable", never>;
  readonly supportsInterface: Fn<"supportsInterface", [interfaceId: `0x${string}`], boolean, never, "view", never>;
  readonly name: Fn<"name", [id: bigint], string, never, "view", never>;
  readonly symbol: Fn<"symbol", [id: bigint], string, never, "view", never>;
  readonly decimals: Fn<"decimals", [id: bigint], number, never, "view", never>;
  readonly contractURI: Fn<"contractURI", readonly [], string, never, "view", never>;
  readonly tokenURI: Fn<"tokenURI", [id: bigint], string, never, "view", never>;
  readonly totalSupply: Fn<"totalSupply", [id: bigint], bigint, never, "view", never>;
  readonly Transfer: (new (value: {
    readonly caller: Address;
    readonly sender: Address;
    readonly receiver: Address;
    readonly id: bigint;
    readonly amount: bigint;
  } & Emitted) => {
    readonly caller: Address;
    readonly sender: Address;
    readonly receiver: Address;
    readonly id: bigint;
    readonly amount: bigint;
  } & Emitted & {
    readonly _tag: "Transfer";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly sender: Indexed<Address, never>;
      readonly receiver: Indexed<Address, never>;
      readonly id: Indexed<bigint, never>;
    };
  };
  readonly OperatorSet: (new (value: {
    readonly owner: Address;
    readonly spender: Address;
    readonly approved: boolean;
  } & Emitted) => {
    readonly owner: Address;
    readonly spender: Address;
    readonly approved: boolean;
  } & Emitted & {
    readonly _tag: "OperatorSet";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly spender: Indexed<Address, never>;
    };
  };
  readonly Approval: (new (value: {
    readonly owner: Address;
    readonly spender: Address;
    readonly id: bigint;
    readonly amount: bigint;
  } & Emitted) => {
    readonly owner: Address;
    readonly spender: Address;
    readonly id: bigint;
    readonly amount: bigint;
  } & Emitted & {
    readonly _tag: "Approval";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly spender: Indexed<Address, never>;
      readonly id: Indexed<bigint, never>;
    };
  };
};
export declare const Erc6909: At<typeof definitions>;

// @ethect/core/Erc721
declare const safeTransferFromWithoutData: Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint], void, never, "payable", never>;
declare const safeTransferFromWithData: Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint, data: `0x${string}`], void, never, "payable", never>;
export declare const balanceOf: Fn<"balanceOf", [owner: Address], bigint, never, "view", never>;
export declare const ownerOf: Fn<"ownerOf", [tokenId: bigint], Address, never, "view", never>;
export declare const transferFrom: Fn<"transferFrom", [from: Address, to: Address, tokenId: bigint], void, never, "payable", never>;
export declare const approve: Fn<"approve", [approved: Address, tokenId: bigint], void, never, "payable", never>;
export declare const setApprovalForAll: Fn<"setApprovalForAll", [operator: Address, approved: boolean], void, never, "nonpayable", never>;
export declare const getApproved: Fn<"getApproved", [tokenId: bigint], Address, never, "view", never>;
export declare const isApprovedForAll: Fn<"isApprovedForAll", [owner: Address, operator: Address], boolean, never, "view", never>;
export declare const supportsInterface: Fn<"supportsInterface", [interfaceId: `0x${string}`], boolean, never, "view", never>;
export declare const name: Fn<"name", readonly [], string, never, "view", never>;
export declare const symbol: Fn<"symbol", readonly [], string, never, "view", never>;
export declare const tokenURI: Fn<"tokenURI", [tokenId: bigint], string, never, "view", never>;
export declare const totalSupply: Fn<"totalSupply", readonly [], bigint, never, "view", never>;
export declare const tokenByIndex: Fn<"tokenByIndex", [index: bigint], bigint, never, "view", never>;
export declare const tokenOfOwnerByIndex: Fn<"tokenOfOwnerByIndex", [owner: Address, index: bigint], bigint, never, "view", never>;
export declare const Transfer: (new (value: {
  readonly from: Address;
  readonly to: Address;
  readonly tokenId: bigint;
} & Emitted) => {
  readonly from: Address;
  readonly to: Address;
  readonly tokenId: bigint;
} & Emitted & {
  readonly _tag: "Transfer";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly from: Indexed<Address, never>;
    readonly to: Indexed<Address, never>;
    readonly tokenId: Indexed<bigint, never>;
  };
};
export declare const Approval: (new (value: {
  readonly owner: Address;
  readonly approved: Address;
  readonly tokenId: bigint;
} & Emitted) => {
  readonly owner: Address;
  readonly approved: Address;
  readonly tokenId: bigint;
} & Emitted & {
  readonly _tag: "Approval";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly owner: Indexed<Address, never>;
    readonly approved: Indexed<Address, never>;
    readonly tokenId: Indexed<bigint, never>;
  };
};
export declare const ApprovalForAll: (new (value: {
  readonly owner: Address;
  readonly operator: Address;
  readonly approved: boolean;
} & Emitted) => {
  readonly owner: Address;
  readonly operator: Address;
  readonly approved: boolean;
} & Emitted & {
  readonly _tag: "ApprovalForAll";
}) & {
  readonly signature: string;
  readonly topic: `0x${string}`;
  readonly indexed: {
    readonly owner: Indexed<Address, never>;
    readonly operator: Indexed<Address, never>;
  };
};
export declare const safeTransferFrom: Overloaded<"safeTransferFrom", Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint], void, never, "payable", never> | Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint, data: `0x${string}`], void, never, "payable", never>>;
declare const definitions: {
  readonly balanceOf: Fn<"balanceOf", [owner: Address], bigint, never, "view", never>;
  readonly ownerOf: Fn<"ownerOf", [tokenId: bigint], Address, never, "view", never>;
  readonly safeTransferFrom: Overloaded<"safeTransferFrom", Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint], void, never, "payable", never> | Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint, data: `0x${string}`], void, never, "payable", never>>;
  readonly "safeTransferFrom(address,address,uint256)": Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint], void, never, "payable", never>;
  readonly "safeTransferFrom(address,address,uint256,bytes)": Fn<"safeTransferFrom", [from: Address, to: Address, tokenId: bigint, data: `0x${string}`], void, never, "payable", never>;
  readonly transferFrom: Fn<"transferFrom", [from: Address, to: Address, tokenId: bigint], void, never, "payable", never>;
  readonly approve: Fn<"approve", [approved: Address, tokenId: bigint], void, never, "payable", never>;
  readonly setApprovalForAll: Fn<"setApprovalForAll", [operator: Address, approved: boolean], void, never, "nonpayable", never>;
  readonly getApproved: Fn<"getApproved", [tokenId: bigint], Address, never, "view", never>;
  readonly isApprovedForAll: Fn<"isApprovedForAll", [owner: Address, operator: Address], boolean, never, "view", never>;
  readonly supportsInterface: Fn<"supportsInterface", [interfaceId: `0x${string}`], boolean, never, "view", never>;
  readonly name: Fn<"name", readonly [], string, never, "view", never>;
  readonly symbol: Fn<"symbol", readonly [], string, never, "view", never>;
  readonly tokenURI: Fn<"tokenURI", [tokenId: bigint], string, never, "view", never>;
  readonly totalSupply: Fn<"totalSupply", readonly [], bigint, never, "view", never>;
  readonly tokenByIndex: Fn<"tokenByIndex", [index: bigint], bigint, never, "view", never>;
  readonly tokenOfOwnerByIndex: Fn<"tokenOfOwnerByIndex", [owner: Address, index: bigint], bigint, never, "view", never>;
  readonly Transfer: (new (value: {
    readonly from: Address;
    readonly to: Address;
    readonly tokenId: bigint;
  } & Emitted) => {
    readonly from: Address;
    readonly to: Address;
    readonly tokenId: bigint;
  } & Emitted & {
    readonly _tag: "Transfer";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly from: Indexed<Address, never>;
      readonly to: Indexed<Address, never>;
      readonly tokenId: Indexed<bigint, never>;
    };
  };
  readonly Approval: (new (value: {
    readonly owner: Address;
    readonly approved: Address;
    readonly tokenId: bigint;
  } & Emitted) => {
    readonly owner: Address;
    readonly approved: Address;
    readonly tokenId: bigint;
  } & Emitted & {
    readonly _tag: "Approval";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly approved: Indexed<Address, never>;
      readonly tokenId: Indexed<bigint, never>;
    };
  };
  readonly ApprovalForAll: (new (value: {
    readonly owner: Address;
    readonly operator: Address;
    readonly approved: boolean;
  } & Emitted) => {
    readonly owner: Address;
    readonly operator: Address;
    readonly approved: boolean;
  } & Emitted & {
    readonly _tag: "ApprovalForAll";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
      readonly operator: Indexed<Address, never>;
    };
  };
};
export declare const Erc721: At<typeof definitions>;
export { safeTransferFromWithoutData as "safeTransferFrom(address,address,uint256)", safeTransferFromWithData as "safeTransferFrom(address,address,uint256,bytes)" };

// @ethect/core/testing
export * as AnvilNode from "./testing/AnvilNode.mjs";
export * as MockProvider from "./testing/MockProvider.mjs";
export * as TestBundler from "./testing/TestBundler.mjs";
export * as TestCoinbase from "./testing/TestCoinbase.mjs";
export * as TestEns from "./testing/TestEns.mjs";
export * as TestPasskey from "./testing/TestPasskey.mjs";
export * as TestPaymaster from "./testing/TestPaymaster.mjs";
export * as TestSafe from "./testing/TestSafe.mjs";
export * as TestSigner from "./testing/TestSigner.mjs";
export * as TestWallet from "./testing/TestWallet.mjs";

// @ethect/core/testing/AnvilNode
declare const AnvilNode_base: Context.ServiceClass<AnvilNode, "@ethect/core/testing/AnvilNode", {
  readonly httpUrl: string;
  readonly wsUrl: string;
  readonly ipcPath: string;
}>;
export declare class AnvilNode extends AnvilNode_base {}
export interface Options {
  readonly binary?: string;
  readonly args?: ReadonlyArray<string>;
  readonly startTimeout?: Duration.Input;
  readonly reuse?: boolean;
}
export declare const make: (options?: Options) => Effect.Effect<AnvilNode["Service"], AnvilError, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Scope.Scope>;
export declare const layer: (options?: Options) => Layer.Layer<AnvilNode, AnvilError, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem>;
export declare const http: (chain?: Chain) => Layer.Layer<Transport | Chains | Reader, never, AnvilNode>;
export declare const webSocket: (chain?: Chain) => Layer.Layer<Transport | Subscriptions | Chains | Reader, never, AnvilNode>;
export { AnvilError as Error, type PlaceSafeOptions, placeDelegate, placeMulticall3, placeSafe, reorg };

// @ethect/core/testing/MockProvider
export interface MockProvider extends Provider {
  readonly requests: ReadonlyArray<{
    readonly method: string;
    readonly params: unknown;
  }>;
  readonly emit: (event: string, payload: unknown) => void;
  readonly listenerCount: (event: string) => number;
}
export declare const make: (handlers: ReadonlyArray<Handler>) => MockProvider;
export { type Failure, type Handler, type NodeOptions, type Outcome, type ReadOptions, handler, node, read };

// @ethect/core/testing/TestBundler
export interface Options {
  readonly manual?: boolean;
}
export declare const layer: (options?: Options) => Layer.Layer<Bundler, Error, Transport>;
export declare const bundle: Effect.Effect<Hash, Error, Bundler>;
export declare const deployEntryPoint: (version: Version, initCode: Hex) => Effect.Effect<EntryPoint, Error, Transport>;

// @ethect/core/testing/TestCoinbase
export interface Options {
  readonly accounts: ReadonlyArray<Address>;
  readonly chains: readonly [Chain, ...ReadonlyArray<Chain>];
  readonly approve?: NonNullable<Options$1["approve"]>;
  readonly silent?: NonNullable<Options$1["silent"]>;
}
export interface TestCoinbase {
  readonly layer: Layer.Layer<Popup | HttpClient.HttpClient>;
  readonly wallet: TestWallet;
  readonly opened: Effect.Effect<number>;
  readonly block: (blocked: boolean) => Effect.Effect<void>;
  readonly close: Effect.Effect<void>;
  readonly forget: Effect.Effect<void>;
}
export declare const make: (options: Options) => Effect.Effect<TestCoinbase, never, Transport | Scope.Scope>;

// @ethect/core/testing/TestEns
export interface Entry {
  readonly address?: Address;
  readonly chainId?: {
    readonly [chainId: number]: Address;
  };
  readonly coinType?: {
    readonly [coinType: number]: Hex;
  };
  readonly text?: {
    readonly [key: string]: string;
  };
  readonly manager?: Address;
}
export declare const layer: (names: {
  readonly [name: string]: Entry | EnsError;
}) => Layer.Layer<Ens, EnsError>;

// @ethect/core/testing/TestPasskey
export interface Options {
  readonly approve?: (request: {
    readonly kind: "create" | "pick" | "sign";
    readonly credential?: Credential;
  }) => boolean;
  readonly origin?: string;
}
export declare const layer: ({ approve, origin }?: Options) => Layer.Layer<Passkey>;

// @ethect/core/testing/TestPaymaster
export interface Options {
  readonly approve?: (request: Request) => boolean;
}
export declare const layer: ({ approve }?: Options) => Layer.Layer<Paymaster, never, Transport>;

// @ethect/core/testing/TestSafe
export interface TestSafe {
  readonly layer: Layer.Layer<SafeApp>;
  readonly address: Address;
  readonly as: (user: Address) => TestSafe;
  readonly queue: Layer.Layer<SafeQueue>;
  readonly waiting: Effect.Effect<ReadonlyArray<Status>, TestSafeError>;
  readonly messages: Effect.Effect<ReadonlyArray<Signing>>;
  readonly confirm: (id: Hash, owner: Address) => Effect.Effect<void, TestSafeError>;
  readonly execute: (id: Hash) => Effect.Effect<Hash, TestSafeError>;
  readonly fail: (id: Hash) => Effect.Effect<Hash, TestSafeError>;
  readonly reject: (id: Hash) => Effect.Effect<void, TestSafeError>;
  readonly goTo: (other: TestSafe) => Effect.Effect<void>;
  readonly lag: Effect.Effect<void>;
  readonly catchUp: Effect.Effect<void>;
  readonly refuseNext: Effect.Effect<void>;
  readonly leaveNext: Effect.Effect<void>;
  readonly batchNext: Effect.Effect<void>;
  readonly sign: Effect.Effect<void>;
  readonly close: Effect.Effect<void>;
}
export declare const make: (options?: Options) => Effect.Effect<TestSafe, TestSafeError, Transport | Scope.Scope>;
export { TestSafeError as Error, type Options, type Signing };

// @ethect/core/testing/TestSigner
export interface Options {
  readonly atomic?: "supported" | "ready" | "unsupported";
  readonly unattended?: boolean;
  readonly accounts?: ReadonlyArray<Address>;
}
type Account = Address;
export declare const accounts: readonly [Account, Account, Account, Account, Account, Account, Account, Account, Account, Account];
type Key = Redacted.Redacted<Hex>;
export declare const keys: readonly [Key, Key, Key, Key, Key, Key, Key, Key, Key, Key];
export declare const layer: (options?: Options) => Layer.Layer<Signer | Sender>;

// @ethect/core/testing/TestWallet
export interface Request {
  readonly method: string;
  readonly params?: unknown;
}
export interface Profile {
  readonly _tag: "Ambire" | "MetaMask" | "Rainbow" | "Rabby" | "Safe";
  readonly release: string;
  readonly sources: ReadonlyArray<string>;
  readonly eip7702?: ReadonlyArray<number>;
}
export interface Options {
  readonly accounts: ReadonlyArray<Address>;
  readonly atomic?: "supported" | "ready" | "unsupported" | "none";
  readonly approve?: (request: Request) => boolean | Effect.Effect<boolean>;
  readonly chains?: ReadonlyArray<number>;
  readonly like?: Profile;
  readonly silent?: ReadonlyArray<string>;
  readonly signIn?: boolean;
  readonly permitted?: boolean;
  readonly memory?: Memory | null;
}
export interface Memory {
  readonly accounts: ReadonlyArray<Address>;
  readonly permitted: boolean;
  readonly chainId?: number;
  readonly chains: ReadonlyArray<number>;
  readonly upgraded: ReadonlyArray<Address>;
  readonly batches: ReadonlyArray<{
    readonly id: string;
    readonly hash: Hash;
    readonly from: Address;
    readonly chainId: number;
  }>;
  readonly placed: ReadonlyArray<{
    readonly account: Address;
    readonly own: Hex;
    readonly pending: ReadonlyArray<Hash>;
    readonly chainId?: number;
  }>;
}
export interface Announcement {
  readonly id?: string;
  readonly name?: string;
  readonly icon?: string;
}
export interface OnChainsOptions extends Options {
  readonly chains: readonly [number, ...ReadonlyArray<number>];
}
export interface TestWallet {
  readonly provider: Provider;
  readonly wallet: Wallet;
  readonly requests: Effect.Effect<ReadonlyArray<Request>>;
  readonly listenerCount: (event: string) => Effect.Effect<number>;
  readonly setAccounts: (accounts: ReadonlyArray<Address>) => Effect.Effect<void>;
  readonly setChain: (chainId: number) => Effect.Effect<void>;
  readonly disconnect: Effect.Effect<void>;
  readonly unlock: Effect.Effect<void>;
  readonly memory: Effect.Effect<Memory>;
}
export declare const make: (options: Options) => Effect.Effect<TestWallet, never, Transport | Scope.Scope>;
export declare const onChains: (options: OnChainsOptions) => Effect.Effect<TestWallet, never, Chains | Scope.Scope>;
export { announce, profiles };

// @ethect/core/Eip1193
export interface Provider {
  request(args: {
    readonly method: string;
    readonly params?: unknown;
  }): Promise<unknown>;
  on(event: string, listener: (payload: any) => void): unknown;
  removeListener(event: string, listener: (payload: any) => void): unknown;
  readonly namesChain?: true;
}
export declare const make: <R = never>(answer: (method: string, params: unknown) => Effect.Effect<unknown, typeof Wire.Type | TransportError, R>) => Effect.Effect<{
  readonly provider: Provider;
  readonly emit: (event: string, payload: unknown) => void;
}, never, R | Scope.Scope>;
export type Error = TransportError | CodecError;
export declare const listen: (provider: Provider, event: string) => Stream.Stream<unknown, TransportError>;
export declare const accountsChanged: (provider: Provider) => Stream.Stream<ReadonlyArray<Address>, Error>;
export declare const chainChanged: (provider: Provider) => Stream.Stream<number, Error>;
export declare const connect: (provider: Provider) => Stream.Stream<number, Error>;
export declare const disconnect: (provider: Provider) => Stream.Stream<RpcError, Error>;
export declare const bare: (provider: Provider) => Layer.Layer<Transport | Subscriptions>;
export declare const layer: (provider: Provider) => Layer.Layer<Transport | Subscriptions | Reader>;
export { Deadline };

// @ethect/core/Transport
export type Error = RpcError | TransportError;
export declare const Error: Schema.Union<readonly [Schema.Codec<RpcError, {
  readonly _tag: string;
}, never, never>, Schema.Codec<TransportError, {
  readonly _tag: string;
}, never, never>]>;
export type Params = ReadonlyArray<unknown> | {
  readonly [name: string]: unknown;
};
export interface Opened {
  readonly id: string;
  readonly items: Stream.Stream<unknown, Error>;
}
export type Url = string | Redacted.Redacted<string>;
export interface HttpOptions {
  readonly batch?: {
    readonly window?: Duration.Input;
    readonly maxSize?: number;
  };
  readonly traceHeaders?: boolean;
  readonly headers?: Readonly<Record<string, string | Redacted.Redacted<string>>>;
  readonly timeout?: Duration.Input;
  readonly maxAnswerBytes?: number;
}
export interface SocketOptions {
  readonly reconnect?: Schedule.Schedule<unknown, TransportError>;
  readonly keepAlive?: Duration.Input | false;
  readonly timeout?: Duration.Input;
  readonly maxAnswerBytes?: number;
}
export interface PushedItem {
  readonly subscription: string;
  readonly result: unknown;
}
export interface PushConnection {
  readonly request: Transport["Service"]["request"];
  readonly items: PubSub.PubSub<PushedItem>;
  readonly scope: Scope.Scope;
  readonly connections?: Stream.Stream<number, Error>;
  readonly isLive?: (connection: number) => boolean;
}
export interface Connected<R = never, Provided = Transport> extends Chain {
  readonly transport: Layer.Layer<Provided, never, R>;
}
export type Connector<R = never, Provided = Transport> = (chain: Chain) => Connected<R, Provided>;
export type Needs<Entry> = Entry extends Connected<infer R, any> ? R : never;
export type Provides<Entry> = [Entry] extends [Connected<any, Transport | Subscriptions>] ? Transport | Subscriptions : Transport;
export type ProvidesSome<Members extends ReadonlyArray<Connector<any, any>>> = { [Index in keyof Members]: Provides<ReturnType<Members[Index]>>; }[number];
export interface Request {
  readonly method: string;
  readonly params: Params;
}
export interface Member {
  readonly index: number;
  readonly name: string;
  readonly request: (request: Request) => Effect.Effect<unknown, Error>;
}
export interface Retrying {
  readonly while?: (error: Error) => boolean;
  readonly when?: "It is `while`, as `Transport.Retries` has it";
  readonly cooldown?: Duration.Input;
}
export interface Self<Model> {
  readonly chain: Chain;
  readonly transport: string;
  readonly model: Model;
}
export type Wrap<R = never> = <C extends Connected<any, any>>(chain: C) => Connected<Needs<C> | R, Provides<C>>;
export type On<Self> = Self extends Stream.Stream<infer A, infer E, infer R> ? Stream.Stream<A, E | TransportUnknownChain, Exclude<R, Transport> | Chains> : Self extends Effect.Effect<infer A, infer E, infer R> ? Effect.Effect<A, E | TransportUnknownChain, Exclude<R, Transport> | Chains> : never;
export { Chains, Retries, Subscriptions, Timeout, Transport, TransportUnknownChain as UnknownChain, bare, bareChains, chainId, chains, eip1193, fallback, fromChains, fromLayer, http, httpConfig, ipc, isNodeFailure, isTransient, layer, measured, measuredSubscriptions, metrics, on, routed, make as subscriptionsOver, webSocket, webSocketConfig, weighted, wrap, wrapSubscriptions };

// @ethect/core/Tx
export interface Fields {
  readonly nonce?: number | undefined;
  readonly gas?: bigint | undefined;
  readonly maxFeePerGas?: bigint | undefined;
  readonly maxPriorityFeePerGas?: bigint | undefined;
  readonly gasPrice?: bigint | undefined;
  readonly accessList?: AccessList | undefined;
  readonly authorizationList?: List | undefined;
  readonly sidecar?: Sidecar | undefined;
  readonly blobVersionedHashes?: ReadonlyArray<Hash> | undefined;
  readonly maxFeePerBlobGas?: bigint | undefined;
  readonly type?: "legacy" | "eip2930" | "eip1559" | "eip4844" | "eip7702" | (string & {}) | undefined;
}
export interface Maxima {
  readonly maxGasPrice?: bigint;
  readonly maxFee?: bigint;
}
export interface EstimateOptions extends Maxima {
  readonly from?: Address | undefined;
  readonly fields?: Fields | ReadonlyArray<Fields>;
  readonly limit?: "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send" | undefined;
}
export interface EstimatedFields extends Fields {
  readonly gas: bigint;
}
export interface Prepared extends Unsigned {
  readonly nonce: number;
  readonly chainId: number;
  readonly gas: bigint;
}
export interface Cost<out F extends ReadonlyArray<EstimatedFields> = ReadonlyArray<EstimatedFields>> {
  readonly fee: bigint;
  readonly maxFee: bigint;
  readonly fields: F;
}
export interface PlanOptions {
  readonly batch?: "auto" | "atomic" | "never";
  readonly from?: Address;
}
export interface OnSigned<E = never, R = never> {
  readonly onSigned?: (signed: Signed, of: {
    readonly call: number;
    readonly kind: "send" | "raise" | "cancel";
  }) => Effect.Effect<unknown, E, R>;
}
export interface SubmitOptions extends Maxima {
  readonly from?: Address;
  readonly id?: string;
  readonly capabilities?: Asked;
  readonly fields?: Fields | ReadonlyArray<Fields>;
  readonly limit?: "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send" | undefined;
  readonly timeout?: Duration.Input;
}
export interface SubmitCallsOptions extends SubmitOptions, Pick<PlanOptions, "batch"> {}
export interface WaitOptions<Errors extends Constructors = readonly [], Calls extends Sendable | ReadonlyArray<Sendable> = readonly []> {
  readonly confirmations?: number | "safe" | "finalized";
  readonly calls?: Calls;
  readonly errors?: Errors;
  readonly timeout?: Duration.Input;
}
export interface ReplaceOptions extends Maxima {
  readonly limit?: "It is `maxGasPrice`, for a unit of gas. `maxFee` is for the whole send" | undefined;
  readonly fees?: Pick<Fields, "maxFeePerGas" | "maxPriorityFeePerGas" | "gasPrice">;
  readonly timeout?: Duration.Input;
}
export interface ReceiptOptions<Errors extends Constructors = readonly []> {
  readonly errors?: Errors;
}
export interface PreconfirmedOptions {
  readonly every?: Duration.Input;
}
export interface Preconfirmed {
  readonly transactionHash: Hash;
  readonly blockNumber: bigint;
  readonly status: Status$1;
  readonly gasUsed: bigint;
  readonly logs: ReadonlyArray<Log>;
}
export interface SendOptions extends PlanOptions, Omit<SubmitOptions, "id"> {
  readonly confirmations?: number | "safe" | "finalized";
  readonly sync?: Duration.Input;
}
export interface SendOnceOptions<R = never> extends Omit<SendOptions, "sync"> {
  readonly key: string;
  readonly onSent?: (sent: Pending) => Effect.Effect<unknown, never, R>;
}
export interface Misplaced {
  readonly from?: "Give it in the options: { from }" | undefined;
  readonly account?: "Give `from` in the options: { from }" | undefined;
  readonly address?: "The field is `to`" | undefined;
  readonly amount?: "The field is `value`, in wei" | undefined;
  readonly input?: "The field is `data`" | undefined;
  readonly chain?: "The transport says the chain: Transport.on(chain)" | undefined;
  readonly chainId?: "The transport says the chain: Transport.on(chain)" | undefined;
  readonly nonce?: "Give it in the options: { fields: { nonce } }" | undefined;
  readonly gas?: "Give it in the options: { fields: { gas } }" | undefined;
  readonly gasLimit?: "Give `gas` in the options: { fields: { gas } }" | undefined;
  readonly maxFeePerGas?: "Give it in the options: { fields: { maxFeePerGas } }" | undefined;
  readonly maxPriorityFeePerGas?: "Give it in the options: { fields: { maxPriorityFeePerGas } }" | undefined;
  readonly gasPrice?: "Give it in the options: { fields: { gasPrice } }" | undefined;
  readonly maxFeePerBlobGas?: "Give it in the options: { fields: { maxFeePerBlobGas } }" | undefined;
  readonly accessList?: "Give it in the options: { fields: { accessList } }" | undefined;
  readonly authorizationList?: "Give it in the options: { fields: { authorizationList } }" | undefined;
  readonly sidecar?: "Give it in the options: { fields: { sidecar } }" | undefined;
  readonly blobVersionedHashes?: "Give it in the options: { fields: { blobVersionedHashes } }" | undefined;
  readonly type?: "Give it in the options: { fields: { type } }" | undefined;
  readonly fields?: "Give it in the options: { fields }" | undefined;
  readonly batch?: "Give it in the options: { batch }" | undefined;
  readonly confirmations?: "Give it in the options: { confirmations }" | undefined;
  readonly timeout?: "Give it in the options: { timeout }" | undefined;
  readonly maxGasPrice?: "Give it in the options: { maxGasPrice }" | undefined;
  readonly maxFee?: "Give it in the options: { maxFee }" | undefined;
  readonly limit?: "Give `maxGasPrice` in the options: { maxGasPrice }" | undefined;
  readonly sync?: "Give it in the options: { sync }" | undefined;
  readonly capabilities?: "Give it in the options: { capabilities }" | undefined;
  readonly onSigned?: "Give it in the options: { onSigned }" | undefined;
  readonly key?: "Give it in the options of Tx.sendOnce: { key }" | undefined;
  readonly onSent?: "Give it in the options of Tx.sendOnce: { key, onSent }" | undefined;
}
export type Sendable = (Call<any, any, any> | Write<any, any, any, any> | Creation<any, any, any>) & Misplaced & {
  readonly [Effect.TypeId]?: "This call only reads: run it with yield*, or give it to Tx.simulate";
};
export type Simulatable = Sendable | (Call<any, any, any> & Misplaced);
export type Reverts<Calls> = (Calls extends ReadonlyArray<infer C> ? C : Calls) extends (infer U) ? U extends {
  readonly data: Data<any, infer E, any, any>;
} ? E : never : never;
export type Fails<Calls> = (Calls extends ReadonlyArray<infer C> ? C : Calls) extends (infer U) ? U extends {
  readonly data: Data<any, any, any, infer F>;
} ? F : never : never;
export type Step<E = unknown, F = never> = Step.Calls<E, F>;
export declare namespace Step {
  interface Calls<out E = unknown, out F = never> {
    readonly _tag: "Calls";
    readonly calls: ReadonlyArray<Call<unknown, E, F>>;
    readonly atomic: boolean;
    readonly from: Address;
    readonly chainId: number;
  }
}
export type Pending = Transactions | Handle;
export interface Transactions {
  readonly _tag: "Transactions";
  readonly hashes: ReadonlyArray<Hash>;
  readonly others?: ReadonlyArray<ReadonlyArray<Hash>>;
  readonly nonces?: ReadonlyArray<number>;
  readonly fields?: ReadonlyArray<Fields>;
  readonly contents?: ReadonlyArray<Hash>;
  readonly calls?: ReadonlyArray<Encoded$1>;
  readonly from: Address;
  readonly chainId: number;
  readonly atomic?: true;
}
export interface Handle {
  readonly _tag: "Handle";
  readonly kind: "eip5792" | "erc4337" | (string & {});
  readonly id: string;
  readonly hashes?: ReadonlyArray<Hash>;
  readonly from: Address;
  readonly chainId: number;
  readonly signed?: string;
}
export declare namespace Handle {
  type Status = {
    readonly _tag: "Pending";
  } | {
    readonly _tag: "Included";
    readonly hashes: ReadonlyArray<Hash>;
    readonly receipts?: ReadonlyArray<Receipt>;
    readonly logs?: {
      readonly from: number;
      readonly to: number;
    };
  } | {
    readonly _tag: "Reverted";
    readonly hashes: ReadonlyArray<Hash>;
    readonly receipts?: ReadonlyArray<Receipt>;
    readonly call?: number;
    readonly data?: Hex;
    readonly undone?: string;
    readonly logs?: {
      readonly from: number;
      readonly to: number;
    };
  } | {
    readonly _tag: "Dropped";
    readonly replacedBy?: Hash;
  };
}
export declare namespace Pending {
  interface Codec extends Schema.Codec<Pending, Encoded> {}
  type Encoded = {
    readonly _tag: "Transactions";
    readonly hashes: ReadonlyArray<string>;
    readonly others?: ReadonlyArray<ReadonlyArray<string>> | undefined;
    readonly nonces?: ReadonlyArray<number> | undefined;
    readonly fields?: ReadonlyArray<Fields> | undefined;
    readonly contents?: ReadonlyArray<string> | undefined;
    readonly calls?: ReadonlyArray<EncodedCall> | undefined;
    readonly from: string;
    readonly chainId: number;
    readonly atomic?: true | undefined;
  } | {
    readonly _tag: "Handle";
    readonly kind: string;
    readonly id: string;
    readonly hashes?: ReadonlyArray<string> | undefined;
    readonly from: string;
    readonly chainId: number;
    readonly signed?: string | undefined;
  };
  interface Authorization {
    readonly chainId: string;
    readonly nonce: string;
    readonly address: string;
    readonly yParity: string;
    readonly r: string;
    readonly s: string;
  }
  interface EncodedCall {
    readonly to: string | null;
    readonly data: string;
    readonly value: string;
  }
  interface Fields {
    readonly nonce?: number | undefined;
    readonly gas?: string | undefined;
    readonly maxFeePerGas?: string | undefined;
    readonly maxPriorityFeePerGas?: string | undefined;
    readonly gasPrice?: string | undefined;
    readonly accessList?: ReadonlyArray<{
      readonly address: string;
      readonly storageKeys: ReadonlyArray<string>;
    }> | undefined;
    readonly authorizationList?: ReadonlyArray<Authorization> | undefined;
    readonly blobVersionedHashes?: ReadonlyArray<string> | undefined;
    readonly maxFeePerBlobGas?: string | undefined;
    readonly type?: string | undefined;
  }
}
export declare const Pending: Pending.Codec;
export interface ReasonEncoded {
  readonly _tag: string;
}
export interface RevertedEncoded {
  readonly _tag: "TxReverted";
  readonly reason: ReasonEncoded;
  readonly call?: number;
  readonly receipts: ReadonlyArray<(typeof schema)["Encoded"]>;
  readonly outOfGas?: true;
  readonly cause?: Encoded$2 | {
    readonly _tag: "TransportError";
    readonly message: string;
  };
}
export interface Reverted<out E = unknown> extends Cause.YieldableError {
  readonly _tag: "TxReverted";
  readonly reason: E | Revert | TxUnexplained;
  readonly call?: number;
  readonly receipts: ReadonlyArray<Receipt>;
  readonly outOfGas?: true;
  readonly undone?: string;
  readonly cause?: Error;
}
export declare const Reverted: {
  new <E = unknown>(fields: {
    readonly reason: E | Revert | TxUnexplained;
    readonly call?: number;
    readonly receipts: ReadonlyArray<Receipt>;
    readonly outOfGas?: true;
    readonly undone?: string;
    readonly cause?: Error;
  }): Reverted<E>;
  readonly prototype: Reverted<any>;
  schema<const Errors extends ReadonlyArray<Schema.Top>>(errors: Errors): RevertedSchema<Errors[number]["Type"]>;
};
export interface RevertedSchema<E> extends Schema.Codec<Reverted<E>, RevertedEncoded> {}
export type Failure<E, F = never> = SignerRejected | Reverted<E> | TxDropped | TxLost | TxUnsupported | TxNoContract | TxPartial | AbiError | SignerError | Error | F;
export interface Broadcast {
  readonly send: (raw: Hex) => Effect.Effect<Hash | Receipt, Error | CodecError, Transport>;
}
export declare const Broadcast: Context.Reference<Broadcast>;
export declare const GasMargin: Context.Reference<number>;
export type Fees = (now: {
  readonly base: bigint;
  readonly tip: bigint;
}) => {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
};
export declare const Fees: Context.Reference<Fees>;
export type Given<Options, O> = Options & (O extends Options ? { readonly [K in keyof O]: K extends keyof Options ? K extends "from" | "method" | "metadata" ? O[K] : unknown : never; } : O);
export interface SimulateOptions {
  readonly from?: Address | undefined;
  readonly block?: BlockId;
  readonly stateOverride?: StateOverride;
  readonly blockOverride?: BlockOverride;
  readonly authorizationList?: List;
  readonly method?: "override" | "simulateV1";
}
export interface Simulation<C extends ReadonlyArray<unknown>, Unmeasured = undefined> {
  readonly results: { readonly [I in keyof C]: C[I] extends {
    readonly data: Data<infer A, any, any, any>;
  } ? A : Hex; };
  readonly gas: { readonly [I in keyof C]: bigint; } | Unmeasured;
}
export interface SimulatedBlock {
  readonly calls: ReadonlyArray<Simulatable>;
  readonly blockOverride?: BlockOverride;
  readonly stateOverride?: StateOverride;
}
export interface SimulateBlocksOptions extends Pick<SimulateOptions, "from" | "block" | "authorizationList"> {}
export interface PreviewOptions extends Omit<SimulateOptions, "method"> {
  readonly account?: Address;
  readonly tokens?: ReadonlyArray<Address>;
  readonly metadata?: boolean;
}
export type Change = Change.Ether | Change.Token | Change.Nft;
export declare namespace Change {
  interface Ether {
    readonly _tag: "Ether";
    readonly before: bigint;
    readonly after: bigint;
    readonly diff: bigint;
  }
  interface Token {
    readonly _tag: "Token";
    readonly token: Address;
    readonly before: bigint;
    readonly after: bigint;
    readonly diff: bigint;
  }
  interface Nft {
    readonly _tag: "Nft";
    readonly token: Address;
    readonly id: bigint;
    readonly before: bigint;
    readonly after: bigint;
    readonly diff: bigint;
  }
  interface DescribedToken extends Token {
    readonly symbol: string | undefined;
    readonly decimals: number | undefined;
  }
  interface DescribedNft extends Nft {
    readonly symbol: string | undefined;
  }
  type Described = Ether | DescribedToken | DescribedNft;
}
export type Approval = Approval.Token | Approval.Nft | Approval.All;
export declare namespace Approval {
  interface Token {
    readonly _tag: "Token";
    readonly token: Address;
    readonly spender: Address;
    readonly amount: bigint;
  }
  interface Nft {
    readonly _tag: "Nft";
    readonly token: Address;
    readonly spender: Address;
    readonly id: bigint;
  }
  interface All {
    readonly _tag: "All";
    readonly token: Address;
    readonly spender: Address;
  }
  interface DescribedToken extends Token {
    readonly symbol: string | undefined;
    readonly decimals: number | undefined;
  }
  interface DescribedNft extends Nft {
    readonly symbol: string | undefined;
  }
  interface DescribedAll extends All {
    readonly symbol: string | undefined;
  }
  type Described = DescribedToken | DescribedNft | DescribedAll;
}
export interface Unread {
  readonly token: Address;
  readonly id?: bigint;
  readonly spender?: Address;
}
export interface Preview<C extends ReadonlyArray<unknown>, Metadata extends boolean = false> extends Simulation<C, never> {
  readonly changes: ReadonlyArray<Metadata extends true ? Change.Described : Change>;
  readonly approvals: ReadonlyArray<Metadata extends true ? Approval.Described : Approval>;
  readonly unread: ReadonlyArray<Unread>;
}
export { TxDropped as Dropped, TxLost as Lost, TxNoContract as NoContract, Once, TxOnceError as OnceError, Options, TxPartial as Partial, type Receipt, TxUnexplained as Unexplained, TxUnsupported as Unsupported, batch, cancel, capabilities, confirmations, delegate, estimate, fields, forget, from, fromJson, fromSigned, id, isOutcome, isUnsent, maxFee, maxGasPrice, plan, preconfirmed, prepare, preview, receipt, send, sendOnce, simulate, simulateBlocks, speedUp, submit, sync, timeout, toJson, value, wait };

// @ethect/core/Connection
export type State = Disconnected | Connecting | Reconnecting | Connected;
export declare const State: Schema.Codec<State, State.Encoded>;
export declare namespace State {
  type Encoded = Settled | Connecting;
  type Settled = {
    readonly _tag: "Disconnected";
    readonly left?: string | undefined;
    readonly asked?: string | undefined;
  } | Known;
  type Known = {
    readonly _tag: "Reconnecting";
    readonly wallet: string;
    readonly accounts: ReadonlyArray<string>;
    readonly chainId: number;
    readonly host?: true | undefined;
    readonly asked?: string | undefined;
  } | {
    readonly _tag: "Connected";
    readonly wallet: string;
    readonly accounts: readonly [string, ...Array<string>];
    readonly chainId: number;
    readonly host?: true | undefined;
  };
  interface Connecting {
    readonly _tag: "Connecting";
    readonly wallet: string;
    readonly left?: string | undefined;
    readonly replaces?: Known | undefined;
  }
}
export interface Disconnected {
  readonly _tag: "Disconnected";
  readonly left?: string;
  readonly asked?: string;
}
export interface Connecting {
  readonly _tag: "Connecting";
  readonly wallet: string;
  readonly left?: string;
  readonly replaces?: Connected | Reconnecting;
}
export interface Reconnecting {
  readonly _tag: "Reconnecting";
  readonly wallet: string;
  readonly accounts: ReadonlyArray<Address>;
  readonly chainId: number;
  readonly host?: true;
  readonly asked?: string;
}
export interface Connected {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [Address, ...Array<Address>];
  readonly chainId: number;
  readonly host?: true;
}
export interface Session {
  readonly provider: Provider;
  readonly scope: Scope.Scope;
}
export interface Waiting {
  readonly id: number;
  readonly wallet: string;
  readonly for: "Connect" | "Sign" | "Send" | "Switch" | "Watch";
  readonly shows: Option.Option<Shown>;
}
export interface CookieOptions {
  readonly name?: string;
  readonly maxAge?: Duration.Input;
  readonly path?: string;
  readonly domain?: string;
  readonly secure?: boolean;
  readonly sameSite?: "strict" | "lax" | "none";
  readonly partitioned?: boolean;
}
export declare const get: Effect.Effect<State, never, Connection>;
export declare const changes: Stream.Stream<State, never, Connection>;
export declare const waiting: Stream.Stream<Option.Option<Waiting>, never, Connection>;
export declare const connect: (wallet: Wallet) => Effect.Effect<Connected, SignerRejected | SignerError, Connection>;
export declare const cancel: Effect.Effect<void, never, Connection>;
export declare const reconnect: Effect.Effect<State, never, Connection>;
export declare const disconnect: Effect.Effect<void, never, Connection>;
export declare const switchChain: (chain: number | Chain) => Effect.Effect<void, SignerRejected | SignerError, Connection>;
export declare const watchAsset: (asset: WatchAsset) => Effect.Effect<void, SignerRejected | SignerError, Connection>;
export declare const session: Effect.Effect<Session, SignerError, Connection>;
export { Connection, type Options, fromCookie, fromJson, layer, page, remembered, toCookie, toJson };

// @ethect/core/Wallets
export type Kind = "extension" | "phone" | "passkey" | "any";
export interface Get {
  readonly ios?: string;
  readonly android?: string;
  readonly site?: string;
}
export type Shown = Code | Window | App;
export interface Code {
  readonly _tag: "Code";
  readonly uri: string;
  readonly link?: string;
  readonly cancel: Effect.Effect<void>;
}
export interface Window {
  readonly _tag: "Window";
  readonly open: Effect.Effect<void>;
  readonly cancel: Effect.Effect<void>;
}
export interface App {
  readonly _tag: "App";
  readonly link: string;
}
export interface Wallet {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly kind?: Kind;
  readonly get?: Get;
  readonly shows?: Stream.Stream<Option.Option<Shown>>;
  readonly provider: Effect.Effect<Provider, SignerError>;
  readonly host?: boolean;
  readonly disconnect?: Effect.Effect<void>;
  readonly forget?: Effect.Effect<void>;
  readonly cancel?: Effect.Effect<void>;
}
export interface Info extends Pick<Wallet, "id" | "name" | "icon" | "kind" | "get" | "host"> {}
export declare const Info: Schema.Codec<Info>;
export declare const info: ({ get, host, icon, id, kind, name }: Wallet) => Info;
export declare const get: Effect.Effect<ReadonlyArray<Wallet>, never, Wallets>;
export declare const changes: Stream.Stream<ReadonlyArray<Wallet>, never, Wallets>;
export declare const more: Effect.Effect<void, WalletsError, Wallets>;
export declare const find: (id: string) => Effect.Effect<Option.Option<Wallet>, never, Wallets>;
export { WalletsError as Error, Wallets, all, browser, map, of, revoking, storage };

// named above: abi/Type
export declare const TypeId = "~@ethect/core/Abi/Type";
declare const StopId: unique symbol;
declare abstract class Stop {
  readonly [StopId] = true;
}
export declare class Refusal extends Stop {
  readonly reason: string;
  readonly tag: Tag;
  readonly path: Array<string | number>;
  constructor(reason: string, tag?: Tag);
  get message(): string;
}
export declare class Failure<out E> extends Stop {
  readonly error: E;
  constructor(error: E);
}
export type Source = {
  readonly kind: "elementary";
} |
{
  readonly kind: "struct";
  readonly fields: {
    readonly [name: string]: Type<any, any>;
  };
  readonly name?: string;
} | {
  readonly kind: "tuple";
  readonly items: ReadonlyArray<Type<any, any>>;
} | {
  readonly kind: "array";
  readonly item: Type<any, any>;
  readonly length: number | undefined;
} |
{
  readonly kind: "map";
  readonly from: Type<any, any>;
  readonly decode: (value: any) => unknown;
  readonly encode: (value: any) => unknown;
  readonly fails: boolean;
} | {
  readonly kind: "class";
  readonly struct: Type<any, any>;
  readonly make: (value: any) => unknown;
} |
{
  readonly kind: "oneOf";
  readonly types: ReadonlyArray<Type<any, any>>;
} |
{
  readonly kind: "schema";
  readonly schema: unknown;
} | {
  readonly kind: "invalid";
};
export interface Codec<out T, out E = never> {
  readonly layout: Layout;
  readonly toPlain: (value: unknown) => Value | Refusal | Failure<E>;
  readonly fromPlain: (plain: Value) => T | Refusal | Failure<E>;
  readonly same: boolean;
  readonly source: Source;
}
export declare const make: <T, E = never>(codec: Codec<T, E>) => Type<T, E>;
export interface Component {
  readonly name: string | undefined;
  readonly layout: Layout;
}
interface Laid {
  readonly signature: string;
  readonly dynamic: boolean;
  readonly headSize: number;
  readonly components?: ReadonlyArray<Component>;
  readonly among?: ReadonlyArray<Layout>;
  readonly pick?: Pick;
}
export type Pick = <R extends Reading>(reading: R, start: number, head: number, readAt: (reading: R, start: number, head: number, layout: Layout) => Value) => Value;
export interface Reading {
  failure: string | undefined;
}
export type Layout = (Laid & {
  readonly kind: "address" | "bool" | "bytes" | "string";
}) | (Laid & {
  readonly kind: "uint" | "int";
  readonly bits: number;
}) | (Laid & {
  readonly kind: "fixedBytes";
  readonly size: number;
}) |
(Laid & {
  readonly kind: "array";
  readonly item: Layout;
  readonly length: number | undefined;
}) | (Laid & {
  readonly kind: "tuple";
  readonly components: ReadonlyArray<Component>;
}) |
(Laid & {
  readonly kind: "invalid";
  readonly reason: string;
});
export { type Indexed, type Reference, type Type, type Value, layoutOf };

// named above: abi/codec/layout
export declare const layoutOf: (type: Type<any, any>) => Layout;

// named above: abi/codec/parameters
export type Failed = AbiError | Failure<unknown>;

// named above: abi/json/elementary
declare const types: {
  uint8: Type<number, never>;
  uint16: Type<number, never>;
  uint24: Type<number, never>;
  uint32: Type<number, never>;
  uint40: Type<number, never>;
  uint48: Type<number, never>;
  uint56: Type<bigint, never>;
  uint64: Type<bigint, never>;
  uint72: Type<bigint, never>;
  uint80: Type<bigint, never>;
  uint88: Type<bigint, never>;
  uint96: Type<bigint, never>;
  uint104: Type<bigint, never>;
  uint112: Type<bigint, never>;
  uint120: Type<bigint, never>;
  uint128: Type<bigint, never>;
  uint136: Type<bigint, never>;
  uint144: Type<bigint, never>;
  uint152: Type<bigint, never>;
  uint160: Type<bigint, never>;
  uint168: Type<bigint, never>;
  uint176: Type<bigint, never>;
  uint184: Type<bigint, never>;
  uint192: Type<bigint, never>;
  uint200: Type<bigint, never>;
  uint208: Type<bigint, never>;
  uint216: Type<bigint, never>;
  uint224: Type<bigint, never>;
  uint232: Type<bigint, never>;
  uint240: Type<bigint, never>;
  uint248: Type<bigint, never>;
  uint256: Type<bigint, never>;
  int8: Type<number, never>;
  int16: Type<number, never>;
  int24: Type<number, never>;
  int32: Type<number, never>;
  int40: Type<number, never>;
  int48: Type<number, never>;
  int56: Type<bigint, never>;
  int64: Type<bigint, never>;
  int72: Type<bigint, never>;
  int80: Type<bigint, never>;
  int88: Type<bigint, never>;
  int96: Type<bigint, never>;
  int104: Type<bigint, never>;
  int112: Type<bigint, never>;
  int120: Type<bigint, never>;
  int128: Type<bigint, never>;
  int136: Type<bigint, never>;
  int144: Type<bigint, never>;
  int152: Type<bigint, never>;
  int160: Type<bigint, never>;
  int168: Type<bigint, never>;
  int176: Type<bigint, never>;
  int184: Type<bigint, never>;
  int192: Type<bigint, never>;
  int200: Type<bigint, never>;
  int208: Type<bigint, never>;
  int216: Type<bigint, never>;
  int224: Type<bigint, never>;
  int232: Type<bigint, never>;
  int240: Type<bigint, never>;
  int248: Type<bigint, never>;
  int256: Type<bigint, never>;
  bytes1: Type<`0x${string}`, never>;
  bytes2: Type<`0x${string}`, never>;
  bytes3: Type<`0x${string}`, never>;
  bytes4: Type<`0x${string}`, never>;
  bytes5: Type<`0x${string}`, never>;
  bytes6: Type<`0x${string}`, never>;
  bytes7: Type<`0x${string}`, never>;
  bytes8: Type<`0x${string}`, never>;
  bytes9: Type<`0x${string}`, never>;
  bytes10: Type<`0x${string}`, never>;
  bytes11: Type<`0x${string}`, never>;
  bytes12: Type<`0x${string}`, never>;
  bytes13: Type<`0x${string}`, never>;
  bytes14: Type<`0x${string}`, never>;
  bytes15: Type<`0x${string}`, never>;
  bytes16: Type<`0x${string}`, never>;
  bytes17: Type<`0x${string}`, never>;
  bytes18: Type<`0x${string}`, never>;
  bytes19: Type<`0x${string}`, never>;
  bytes20: Type<`0x${string}`, never>;
  bytes21: Type<`0x${string}`, never>;
  bytes22: Type<`0x${string}`, never>;
  bytes23: Type<`0x${string}`, never>;
  bytes24: Type<`0x${string}`, never>;
  bytes25: Type<`0x${string}`, never>;
  bytes26: Type<`0x${string}`, never>;
  bytes27: Type<`0x${string}`, never>;
  bytes28: Type<`0x${string}`, never>;
  bytes29: Type<`0x${string}`, never>;
  bytes30: Type<`0x${string}`, never>;
  bytes31: Type<`0x${string}`, never>;
  bytes32: Type<`0x${string}`, never>;
  address: Type<Address, never>;
  bool: Type<boolean, never>;
  string: Reference<string, never>;
  bytes: Reference<`0x${string}`, never>;
  uint: Type<bigint, never>;
  int: Type<bigint, never>;
};
export type Elementary = { readonly [Name in keyof typeof types]: (typeof types)[Name] extends Type<infer T> ? T : never; };

// named above: abi/json/fromJson
export declare const fromJson: <const Json extends ReadonlyArray<unknown>>(abi: Json) => At<FromJson<Json>>;

// named above: abi/json/types
type Repeated<Item, Length extends string, Items extends ReadonlyArray<Item> = readonly []> = `${Items["length"]}` extends Length ? Items : Items["length"] extends 32 ? ReadonlyArray<Item> : Repeated<Item, Length, readonly [...Items, Item]>;
type Sized<Item, Length extends string> = Length extends "" ? ReadonlyArray<Item> : Repeated<Item, Length>;
type Listed<Item, Dimensions> = Dimensions extends `[${infer Length}]${infer Outer}` ? Listed<Sized<Item, Length>, Outer> : Item;
type Valued<T, Components> = T extends keyof Elementary ? Elementary[T] : T extends `${infer Item}[${infer Length}]${infer Outer}` ? Listed<Sized<Valued<Item, Components>, Length>, Outer> : T extends "tuple" ? Composite<Components> : unknown;
type ValueOf<Parameter> = Parameter extends {
  readonly type: infer T;
} ? Valued<T, Parameter extends {
  readonly components: infer Components;
} ? Components : undefined> : unknown;
type Positional<Parameters> = { readonly [Index in keyof Parameters]: ValueOf<Parameters[Index]>; } & {};
type ByName<Parameters extends {
  readonly name: string;
}> = { readonly [Parameter in Parameters as Parameter["name"]]: ValueOf<Parameter>; } & {};
type Composite<Parameters> = Parameters extends ReadonlyArray<{
  readonly name: string;
}> ? "" extends Parameters[number]["name"] ? Positional<Parameters> : ByName<Parameters[number]> : Parameters extends ReadonlyArray<unknown> ? Positional<Parameters> : unknown;
type Arguments<Inputs extends ReadonlyArray<unknown>> = { -readonly [Index in keyof Inputs]: ValueOf<Inputs[Index]>; } & {};
type Returned<Outputs> = Outputs extends readonly [] ? void : Outputs extends readonly [infer One] ? ValueOf<One> : Composite<Outputs>;
type MutabilityOf<Item> = Item extends {
  readonly stateMutability: infer M extends Mutability;
} ? M : Item extends {
  readonly constant: true;
} ? "view" : Item extends {
  readonly payable: true;
} ? "payable" : "nonpayable";
export type FunctionOf<Item, E> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs extends ReadonlyArray<unknown>;
} ? Fn<Name, Arguments<Inputs>, Item extends {
  readonly outputs: infer Outputs;
} ? Returned<Outputs> : void, E, MutabilityOf<Item>> : never;
type FieldName<Parameter, Index extends string> = Parameter extends {
  readonly name: infer Name extends string;
} ? Name extends "" ? `arg${Index}` : Name : `arg${Index}`;
type Hashed = "string" | "bytes" | `tuple${string}` | `${string}]`;
type Fields<Inputs> = { readonly [Index in keyof Inputs & `${number}` as FieldName<Inputs[Index], Index>]: Inputs[Index] extends {
  readonly type: "string";
} ? Reference<string> : Type<ValueOf<Inputs[Index]>>; } & {};
type Topics<Inputs> = { readonly [Index in keyof Inputs & `${number}` as FieldName<Inputs[Index], Index>]: Inputs[Index] extends {
  readonly indexed: true;
} ? Indexed<Inputs[Index] extends {
  readonly type: Hashed;
} ? Hex : ValueOf<Inputs[Index]>> : Type<ValueOf<Inputs[Index]>>; } & {};
type ErrorOf<Item> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs;
} ? Fields<Inputs> extends (infer F extends Fields$1) ? ReturnType<typeof make<Name, F>> : never : never;
type EventOf<Item> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs;
} ? Topics<Inputs> extends (infer F extends Fields$1) ? ReturnType<typeof make$1<Name, F, Item extends {
  readonly anonymous: true;
} ? true : false>> : never : never;
type DefinitionOf<Item, E> = Item extends {
  readonly type: "function";
} ? FunctionOf<Item, E> : Item extends {
  readonly type: "event";
} ? EventOf<Item> : ErrorOf<Item>;
type Canonical<T extends string> = T extends "uint" | "int" ? `${T}256` : T extends `${infer Integer extends "uint" | "int"}[${infer Arrays}` ? `${Integer}256[${Arrays}` : T;
type Signed<Parameter> = Parameter extends {
  readonly type: `tuple${infer Arrays}`;
  readonly components: infer Components;
} ? `(${Joined<Components>})${Arrays}` : Parameter extends {
  readonly type: infer T extends string;
} ? Canonical<T> : never;
type Joined<Parameters, Read extends string = ""> = Parameters extends readonly [infer First, ...infer Rest] ? Joined<Rest, `${Read}${Read extends "" ? "" : ","}${Signed<First>}`> : Read;
type SignatureOf<Item> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs;
} ? `${Name}(${Joined<Inputs>})` : never;
type One<T, All = T> = T extends unknown ? ([All] extends [T] ? true : false) : never;
type Shared<Items> = [One<Items>] extends [true] ? false : [One<SignatureOf<Items>>] extends [true] ? false : true;
type Named<Items, Kind extends string> = { readonly [Item in Items as Item extends {
  readonly type: Kind;
  readonly name: infer Name extends string;
} ? Name : never]: Item; };
type Merged<Records> = { readonly [Key in keyof Records]: Records[Key]; } & {};
type Clashing<Items> = (keyof Named<Items, "function"> & keyof Named<Items, "event">) | (keyof Named<Items, "function"> & keyof Named<Items, "error">) | (keyof Named<Items, "event"> & keyof Named<Items, "error">) | "then";
type Functions<Items, E, Clash, Groups = Named<Items, "function">> = { readonly [Name in keyof Groups as Name extends Clash ? never : Name]: Shared<Groups[Name]> extends true ? Overloaded<Name & string, FunctionOf<Groups[Name], E>> : FunctionOf<Groups[Name], E>; } & BySignature<Overloads<Groups, Clash>, E, ""> & BySignature<Clashed<Groups, Clash>, E, "function ">;
type Classes<Items, Kind extends string, Clash, Groups = Named<Items, Kind>> = { readonly [Name in keyof Groups as Name extends Clash ? never : Shared<Groups[Name]> extends true ? never : Name]: DefinitionOf<Groups[Name], never>; } & BySignature<Overloads<Groups, Clash>, never, ""> & BySignature<Clashed<Groups, Clash>, never, `${Kind} `>;
type Overloads<Groups, Clash> = { [Name in keyof Groups]: Name extends Clash ? never : Shared<Groups[Name]> extends true ? Groups[Name] : never; }[keyof Groups];
type Clashed<Groups, Clash> = { [Name in keyof Groups]: Name extends Clash ? Groups[Name] : never; }[keyof Groups];
type BySignature<Items, E, Prefix extends string> = { readonly [Item in Items as `${Prefix}${SignatureOf<Item>}`]: DefinitionOf<Item, E>; };
type Failures<Errs> = InstanceType<Extract<Errs[keyof Errs], Any>>;
export type FromJson<Json extends ReadonlyArray<unknown>> = number extends Json["length"] ? Readonly<Record<string, Fn<string, ReadonlyArray<unknown>, unknown, InstanceType<Any>, Mutability> | Overloaded<string, Fn<string, ReadonlyArray<unknown>, unknown, InstanceType<Any>, Mutability>> | Any$1 | Any>> : Merged<Functions<Json[number], Failures<Classes<Json[number], "error", Clashing<Json[number]>>>, Clashing<Json[number]>> & Classes<Json[number], "event", Clashing<Json[number]>> & Classes<Json[number], "error", Clashing<Json[number]>>>;

// named above: abi/parse/abi
export declare const parse: <const Signatures extends ReadonlyArray<string>>(signatures: Checked<Signatures> extends Signatures ? Signatures : Checked<Signatures>) => At<ParseAll<Signatures>>;

// named above: abi/parse/fn
export declare const parse: <const Signature extends string, const Structs extends ReadonlyArray<string> = readonly []>(signature: CheckedFn<Signature, Structs>, options?: {
  readonly structs: Structs;
}) => ParseFn<Signature, Structs>;

// named above: abi/parse/types
type Space = " " | "\n" | "\t";
type Trim<Text> = Text extends `${Space}${infer Rest}` ? Trim<Rest> : Text extends `${infer Rest}${Space}` ? Trim<Rest> : Text;
type Parameter<T, Name, Topic, Components> = {
  readonly type: T;
  readonly name: Name;
  readonly indexed: Topic;
  readonly components: Components;
};
type Modifier = "calldata" | "memory" | "storage" | "indexed";
type NameIn<Words> = Words extends `${Modifier}${Space}${infer Name}` ? Trim<Name> : Words extends Modifier ? "" : Words;
type Worded<T, Words, Components> = NameIn<Words> extends `${string}${Space}${string}` ? `${NameIn<Words>} is not a name: a name is one word` : Parameter<T, NameIn<Words>, Words extends "indexed" | `indexed${Space}${string}` ? true : false, Components>;
type Based<Base extends string, Dimensions extends string, Words, Structs, Within> = Base extends keyof Elementary ? Worded<`${Base}${Dimensions}`, Words, undefined> : Base extends keyof Structs ? Base extends Within ? `The struct ${Base} holds itself` : Members<Structs[Base], Structs, Within | Base> extends (infer Components) ? Components extends string ? Components : Worded<`tuple${Dimensions}`, Words, Components> : never : Base extends "" ? "A type is expected" : `${Base} is not a type: it is no Solidity type, and no struct of that name is declared`;
type Plain<Text, Structs, Within> = Trim<Text> extends `${infer T}${Space}${infer Words}` ? Typed<T, Payable<Trim<Words>>, Structs, Within> : Typed<Trim<Text>, "", Structs, Within>;
type Payable<Words> = Words extends `payable${Space}${infer Rest}` ? Trim<Rest> : Words extends "payable" ? "" : Words;
type Typed<T, Words, Structs, Within> = T extends keyof Elementary ? Worded<T, Words, undefined> : T extends `${infer Base}[${infer Dimensions}` ? Based<Base, `[${Dimensions}`, Words, Structs, Within> : Based<T & string, "", Words, Structs, Within>;
type Tupled<Components, After> = Trim<After> extends `[${infer Dimensions}` ? Dimensions extends `${infer Arrays}${Space}${infer Words}` ? Worded<`tuple[${Arrays}`, Trim<Words>, Components> : Worded<`tuple[${Dimensions}`, "", Components> : Worded<"tuple", Trim<After>, Components>;
type Cut<Text> = Text extends `${infer Piece})${infer After}` ? Piece extends `${infer First},${string}` ? Text extends `${First},${infer More}` ? [First, ",", More] : never : [Piece, ")", After] : "A parenthesis is not closed";
type Listed<Text, Structs, Within, Before extends ReadonlyArray<unknown> = []> = Text extends `${Space}${infer Rest}` ? Listed<Rest, Structs, Within, Before> : Text extends `)${infer After}` ? Before extends [] ? [Before, After] : "A parameter is missing after a comma" : Text extends `(${infer Inside}` ? Listed<Inside, Structs, Within> extends [infer Components, infer After] ? Cut<After> extends [infer Suffix, infer End, infer More] ? Next<Tupled<Components, Suffix>, End, More, Structs, Within, Before> : Cut<After> : Listed<Inside, Structs, Within> : Cut<Text> extends [infer Piece, infer End, infer More] ? Next<Plain<Piece, Structs, Within>, End, More, Structs, Within, Before> : Cut<Text>;
type Next<One, End, More, Structs, Within, Before extends ReadonlyArray<unknown>> = One extends string ? One : End extends "," ? Listed<More, Structs, Within, [...Before, One]> : [[...Before, One], More];
type Members<Text, Structs, Within, Before extends ReadonlyArray<unknown> = []> = Text extends `${infer First};${infer Rest}` ? Member<First, Structs, Within> extends (infer One) ? One extends string ? One : Members<Rest, Structs, Within, [...Before, One]> : never : Trim<Text> extends "" ? Before extends [] ? "A struct has one member or more" : Before : Member<Text, Structs, Within> extends (infer One) ? One extends string ? One : [...Before, One] : never;
type Member<Text, Structs, Within> = Trim<Text> extends `(${infer Inside}` ? Listed<Inside, Structs, Within> extends [infer Components, infer After] ? Tupled<Components, After> : Listed<Inside, Structs, Within> : Plain<Text, Structs, Within>;
type Mutability<Words> = Words extends `${"external" | "public"}${Space}${infer Rest}` ? Stated<Trim<Rest>> : Words extends "external" | "public" ? "nonpayable" : Stated<Words>;
type Stated<Word> = Word extends "" ? "nonpayable" : Word extends Mutability$1 ? Word : `${Word & string} is not expected after the parameters of a function`;
type NotAName = `${string}${Space}${string}` | "";
type FunctionItem<Text, Structs> = Text extends `${infer Name}(${infer Inputs}` ? Trim<Name> extends NotAName ? `${Trim<Name> & string} is not the name of a function: a name is one word` : Listed<Inputs, Structs, never> extends [infer In, infer After] ? After extends `${infer Said}returns${infer Out}` ? Trim<Out> extends `(${infer Outputs}` ? Listed<Outputs, Structs, never> extends [infer Returned, infer End] ? Trim<End> extends "" ? Finished<Trim<Name>, Mutability<Trim<Said>>, In, Returned> : `${Trim<End> & string} is not expected after what a function returns` : Listed<Outputs, Structs, never> : "returns is followed by what is returned, in parentheses" : Finished<Trim<Name>, Mutability<Trim<After>>, In, readonly []> : Listed<Inputs, Structs, never> : "A function has a name, then its parameters in parentheses";
type Finished<Name, M, Inputs, Outputs> = M extends Mutability$1 ? {
  readonly type: "function";
  readonly name: Name;
  readonly stateMutability: M;
  readonly inputs: Inputs;
  readonly outputs: Outputs;
} : M;
type FieldsItem<Kind extends "event" | "error", Text, Structs> = Text extends `${infer Name}(${infer Inputs}` ? Trim<Name> extends NotAName ? `${Trim<Name> & string} is not the name of an ${Kind}: a name is one word` : Listed<Inputs, Structs, never> extends [infer In, infer After] ? Trim<After> extends "" ? {
  readonly type: Kind;
  readonly name: Trim<Name>;
  readonly inputs: In;
} : [Kind, Trim<After>] extends ["event", "anonymous"] ? {
  readonly type: Kind;
  readonly name: Trim<Name>;
  readonly inputs: In;
  readonly anonymous: true;
} : `${Trim<After> & string} is not expected after the parameters of an ${Kind}` : Listed<Inputs, Structs, never> : `An ${Kind} has a name, then its parameters in parentheses`;
type StructItem<Text, Structs> = Text extends `${infer Name}{${infer Body}}` ? Members<Body, Structs, Trim<Name>> extends (infer Read) ? Read extends string ? Read : undefined : never : "A struct has a name, then its members in braces";
type Read<Signature, Structs> = Signature extends `function${Space}${infer Rest}` ? FunctionItem<Rest, Structs> : Signature extends `event${Space}${infer Rest}` ? FieldsItem<"event", Rest, Structs> : Signature extends `error${Space}${infer Rest}` ? FieldsItem<"error", Rest, Structs> : Signature extends `struct${Space}${infer Rest}` ? StructItem<Rest, Structs> : Signature extends `${"constructor" | "fallback" | "receive"}${"(" | Space}${string}` ? undefined : "A signature starts with function, event, error, struct, constructor, fallback or receive";
type ItemOf<Signature, Structs> = Read<Trim<Signature>, Structs>;
type StructsOf<Signatures> = { readonly [Signature in Signatures as Trim<Signature> extends `struct${Space}${infer Name}{${string}` ? Trim<Name> : never]: Signature extends `${string}{${infer Body}}${string}` ? Body : never; };
type Verdict<Signature, Structs> = string extends Signature ? Signature : ItemOf<Signature, Structs> extends (infer Message extends string) ? Message : Signature;
export type Checked<Signatures extends ReadonlyArray<string>> = { [Index in keyof Signatures]: Verdict<Signatures[Index], StructsOf<Signatures[number]>>; };
export type ParseAll<Signatures extends ReadonlyArray<string>> = string extends Signatures[number] ? FromJson<ReadonlyArray<unknown>> : FromJson<{ [Index in keyof Signatures]: ItemOf<Signatures[Index], StructsOf<Signatures[number]>>; }>;
type AsFunction<Signature> = Signature extends `constructor${infer Rest}` ? Trim<Rest> extends `(${string}` ? `function constructor${Trim<Rest>}` : never : never;
type ConstructorItem<Signature, Structs> = ItemOf<AsFunction<Signature>, Structs> extends (infer Item) ? Item extends string ? Item extends `${string} is not expected after the parameters of a function` ? "Only payable follows the parameters of a constructor" : Item : Item extends {
  readonly stateMutability: "payable" | "nonpayable";
  readonly outputs: readonly [];
} ? Item : "Only payable follows the parameters of a constructor" : never;
export type ConstructorIn<Signatures extends ReadonlyArray<string>> = { [Index in keyof Signatures]: ConstructorItem<Trim<Signatures[Index]>, StructsOf<Signatures[number]>>; }[number];
export type CheckedWithConstructor<Signatures extends ReadonlyArray<string>> = { [Index in keyof Signatures]: [AsFunction<Trim<Signatures[Index]>>] extends [never] ? Verdict<Signatures[Index], StructsOf<Signatures[number]>> : ConstructorItem<Trim<Signatures[Index]>, StructsOf<Signatures[number]>> extends (infer Message extends string) ? Message : Signatures[Index]; };
export type CheckedFn<Signature extends string, Structs extends ReadonlyArray<string>> = string extends Signature ? Signature : ItemOf<Signature, StructsOf<Structs[number]>> extends (infer Item) ? Item extends string ? Item : Item extends {
  readonly type: "function";
} ? Signature : "Fn.parse takes the signature of a function" : never;
export type ParseFn<Signature extends string, Structs extends ReadonlyArray<string> = readonly []> = string extends Signature ? Fn<string, ReadonlyArray<unknown>, unknown, never, Mutability$1> : FunctionOf<ItemOf<Signature, StructsOf<Structs[number]>>, never>;

// named above: abi/schema
export declare const schema: <T, E>(type: Type<T, E>) => Schema.Codec<T, Value>;
export declare const fromSchema: <T>(schema: Schema.Codec<T, any, never, never>) => Type<T>;

// named above: abi/types/Class
export declare const Class: <Self>(name: string) => <const F extends Fields>(fields: F & Solidity<F>) => (new (value: TypeOf<F>) => TypeOf<F>) & Reference<Self, ErrorOf<F>>;

// named above: abi/types/array
export declare const array: <T, E = never>(item: Type<T, E>, length?: number) => Reference<ReadonlyArray<T>, E>;

// named above: abi/types/elementary
export declare const bool: Type<boolean>;
export declare const string: Reference<string>;

// named above: abi/types/fixedBytes
export declare const bytes1: Type<`0x${string}`, never>;
export declare const bytes2: Type<`0x${string}`, never>;
export declare const bytes3: Type<`0x${string}`, never>;
export declare const bytes4: Type<`0x${string}`, never>;
export declare const bytes5: Type<`0x${string}`, never>;
export declare const bytes6: Type<`0x${string}`, never>;
export declare const bytes7: Type<`0x${string}`, never>;
export declare const bytes8: Type<`0x${string}`, never>;
export declare const bytes9: Type<`0x${string}`, never>;
export declare const bytes10: Type<`0x${string}`, never>;
export declare const bytes11: Type<`0x${string}`, never>;
export declare const bytes12: Type<`0x${string}`, never>;
export declare const bytes13: Type<`0x${string}`, never>;
export declare const bytes14: Type<`0x${string}`, never>;
export declare const bytes15: Type<`0x${string}`, never>;
export declare const bytes16: Type<`0x${string}`, never>;
export declare const bytes17: Type<`0x${string}`, never>;
export declare const bytes18: Type<`0x${string}`, never>;
export declare const bytes19: Type<`0x${string}`, never>;
export declare const bytes20: Type<`0x${string}`, never>;
export declare const bytes21: Type<`0x${string}`, never>;
export declare const bytes22: Type<`0x${string}`, never>;
export declare const bytes23: Type<`0x${string}`, never>;
export declare const bytes24: Type<`0x${string}`, never>;
export declare const bytes25: Type<`0x${string}`, never>;
export declare const bytes26: Type<`0x${string}`, never>;
export declare const bytes27: Type<`0x${string}`, never>;
export declare const bytes28: Type<`0x${string}`, never>;
export declare const bytes29: Type<`0x${string}`, never>;
export declare const bytes30: Type<`0x${string}`, never>;
export declare const bytes31: Type<`0x${string}`, never>;
export declare const bytes32: Type<`0x${string}`, never>;

// named above: abi/types/hex
export declare const address: Type<Address>;
export declare const bytes: Reference<Hex>;

// named above: abi/types/indexed
export declare const indexed: {
  <T, E>(type: Reference<T, E>): Indexed<Hex>;
  <T, E>(type: Type<T, E>, stored: "hash"): Indexed<Hex>;
  <T, E>(type: Type<T, E>): Indexed<T, E>;
};

// named above: abi/types/integers
export declare const uint8: Type<number, never>;
export declare const uint16: Type<number, never>;
export declare const uint24: Type<number, never>;
export declare const uint32: Type<number, never>;
export declare const uint40: Type<number, never>;
export declare const uint48: Type<number, never>;
export declare const uint56: Type<bigint, never>;
export declare const uint64: Type<bigint, never>;
export declare const uint72: Type<bigint, never>;
export declare const uint80: Type<bigint, never>;
export declare const uint88: Type<bigint, never>;
export declare const uint96: Type<bigint, never>;
export declare const uint104: Type<bigint, never>;
export declare const uint112: Type<bigint, never>;
export declare const uint120: Type<bigint, never>;
export declare const uint128: Type<bigint, never>;
export declare const uint136: Type<bigint, never>;
export declare const uint144: Type<bigint, never>;
export declare const uint152: Type<bigint, never>;
export declare const uint160: Type<bigint, never>;
export declare const uint168: Type<bigint, never>;
export declare const uint176: Type<bigint, never>;
export declare const uint184: Type<bigint, never>;
export declare const uint192: Type<bigint, never>;
export declare const uint200: Type<bigint, never>;
export declare const uint208: Type<bigint, never>;
export declare const uint216: Type<bigint, never>;
export declare const uint224: Type<bigint, never>;
export declare const uint232: Type<bigint, never>;
export declare const uint240: Type<bigint, never>;
export declare const uint248: Type<bigint, never>;
export declare const uint256: Type<bigint, never>;
export declare const int8: Type<number, never>;
export declare const int16: Type<number, never>;
export declare const int24: Type<number, never>;
export declare const int32: Type<number, never>;
export declare const int40: Type<number, never>;
export declare const int48: Type<number, never>;
export declare const int56: Type<bigint, never>;
export declare const int64: Type<bigint, never>;
export declare const int72: Type<bigint, never>;
export declare const int80: Type<bigint, never>;
export declare const int88: Type<bigint, never>;
export declare const int96: Type<bigint, never>;
export declare const int104: Type<bigint, never>;
export declare const int112: Type<bigint, never>;
export declare const int120: Type<bigint, never>;
export declare const int128: Type<bigint, never>;
export declare const int136: Type<bigint, never>;
export declare const int144: Type<bigint, never>;
export declare const int152: Type<bigint, never>;
export declare const int160: Type<bigint, never>;
export declare const int168: Type<bigint, never>;
export declare const int176: Type<bigint, never>;
export declare const int184: Type<bigint, never>;
export declare const int192: Type<bigint, never>;
export declare const int200: Type<bigint, never>;
export declare const int208: Type<bigint, never>;
export declare const int216: Type<bigint, never>;
export declare const int224: Type<bigint, never>;
export declare const int232: Type<bigint, never>;
export declare const int240: Type<bigint, never>;
export declare const int248: Type<bigint, never>;
export declare const int256: Type<bigint, never>;

// named above: abi/types/map
export declare const map: <A, B>(transformation: {
  readonly decode: (value: A) => B;
  readonly encode: (value: B) => A;
}) => <E>(type: Type<A, E>) => Type<B, E>;
export declare const mapOrFail: <A, B, E1, E2>(transformation: {
  readonly decode: (value: A) => Result.Result<B, E1>;
  readonly encode: (value: B) => Result.Result<A, E2>;
}) => <E>(type: Type<A, E>) => Type<B, E | E1 | E2>;

// named above: abi/types/oneOf
export declare const oneOf: <const Types extends readonly [Type<any, any>, ...Array<Type<any, any>>]>(types: Types) => Type<Types[number] extends Type<infer T, any> ? T : never, Types[number] extends Type<any, infer E> ? E : never>;

// named above: abi/types/struct
export declare const struct: <const F extends Fields>(fields: F & Solidity<F>) => Reference<TypeOf<F>, ErrorOf<F>>;
export type { Fields };

// named above: abi/types/tuple
export declare const tuple: <const Items extends ReadonlyArray<Type<any, any>>>(items: Items) => Reference<Values<Items>, ErrorOf<Items>>;

// named above: blob/errors
declare const BlobError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "BlobError";
} & Readonly<A>;
export declare class BlobError extends BlobError_base<{
  readonly reason: {
    readonly _tag: "InvalidBlob";
  } | {
    readonly _tag: "InvalidSidecar";
  } | {
    readonly _tag: "InvalidBytes";
  } | {
    readonly _tag: "Kzg";
  } | {
    readonly _tag: "NotFound";
  } | {
    readonly _tag: "Unreachable";
  };
  readonly message: string;
}> {}

// named above: blob/services
export interface KzgLibrary {
  readonly commitment: (blob: Uint8Array) => Uint8Array;
  readonly proofs: (blob: Uint8Array) => ReadonlyArray<Uint8Array>;
}
declare const Kzg_base: Context.ServiceClass<Kzg, "@ethect/core/Blob/Kzg", {
  readonly commitment: (blob: Uint8Array) => Effect.Effect<Uint8Array, BlobError>;
  readonly proofs: (blob: Uint8Array) => Effect.Effect<ReadonlyArray<Uint8Array>, BlobError>;
}>;
export declare class Kzg extends Kzg_base {}
declare const Source_base: Context.ServiceClass<Source, "@ethect/core/Blob/Source", {
  readonly blobs: (wanted: {
    readonly transaction: Hash;
    readonly blockTimestamp: bigint;
    readonly hashes: ReadonlyArray<Hash>;
  }) => Effect.Effect<ReadonlyArray<Hex>, BlobError>;
}>;
export declare class Source extends Source_base {}

// named above: blob/sidecar
type Request = Pick<Parameters<Sender["Service"]["submit"]>[0], "delegate" | "fields">;
export declare class Sidecar {
  readonly blobs: ReadonlyArray<Hex>;
  readonly commitments: ReadonlyArray<Hex>;
  readonly proofs: ReadonlyArray<Hex>;
  constructor({ blobs, commitments, proofs }: Pick<Sidecar, "blobs" | "commitments" | "proofs">);
  get versionedHashes(): ReadonlyArray<Hash>;
  get problem(): string | undefined;
  isOf(hashes: ReadonlyArray<Hash>): boolean;
  prepare(fields: Fields, { delegate, fields: given }: Request): Result.Result<Fields, TxUnsupported>;
  priced<E, R>(fees: Effect.Effect<Fields, E, R>, { maxFeePerBlobGas: set }: Fields, asks: boolean): Effect.Effect<Fields, E | TxUnsupported | Error, R | Transport>;
  cost({ maxFeePerBlobGas: cap }: Fields, { maxFeePerBlobGas: set }: Fields): Effect.Effect<Pick<Cost, "fee" | "maxFee">, Error, Transport>;
  attach(signed: Uint8Array): Result.Result<Hex, BlobError>;
}

// named above: call/Reader
export type Reader = Reader$1;
export declare const Reader: Context.Service<Reader, Reader>;

// named above: call/all
export type Calls = ReadonlyArray<View<any, any, any> | Raw | Calls | undefined> | {
  readonly [key: string]: View<any, any, any> | Raw | Calls | undefined;
};
export type Answers<C> = [Calls, [number] extends [C] ? 1 : 0] extends [C, 0] ? unknown : C extends View<infer A, any, any> ? A : C extends Raw ? Hex : C extends undefined ? undefined : { readonly [K in keyof C]: Answers<C[K]>; };
export type Outcomes<C> = [Calls, [number] extends [C] ? 1 : 0] extends [C, 0] ? unknown : C extends View<infer A, infer E, infer F> ? Result.Result<A, E | F | Revert | AbiError> : C extends Raw ? Result.Result<Hex, Revert | AbiError> : C extends undefined ? undefined : { readonly [K in keyof C]: Outcomes<C[K]>; };
export type Failures<C> = [Calls, [number] extends [C] ? 1 : 0] extends [C, 0] ? unknown : C extends View<any, infer E, infer F> ? E | F : C extends Raw | undefined ? never : C extends ReadonlyArray<infer U> ? Failures<U> : { [K in keyof C]: Failures<C[K]>; }[keyof C];
type Others = {
  readonly blockNumber: "`block`";
  readonly blockTag: "`block`";
  readonly blockHash: "`block`";
  readonly account: "`from`";
  readonly gasLimit: "`gas`";
  readonly blockOverrides: "`blockOverride`";
  readonly allowFailure: "`mode`";
};
type Unknown<O, Known> = { readonly [K in Exclude<keyof O, Known>]: unknown extends O[K] ? never : K extends keyof Others ? `\`${K}\` is no option of Call.all: give ${Others[K]}` : `\`${K & string}\` is no option of Call.all`; };
export declare const all: <const C extends Calls, M extends "result" | undefined = undefined, O extends ReadOptions & {
  readonly mode?: M;
} & Unknown<O, keyof ReadOptions | "mode"> = ReadOptions>(calls: C, options?: O & {
  readonly mode?: M;
}) => Effect.Effect<M extends "result" ? { readonly [K in keyof C]: Outcomes<C[K]>; } : { readonly [K in keyof C]: Answers<C[K]>; }, M extends "result" ? Error : Failures<C> | Error$1, Transport | Reader>;

// named above: call/batching/aggregate
export declare const refusalAt: (address: Address, block: BlockId) => Effect.Effect<Error$1 | undefined, never, Transport>;
export declare const aggregateOf: (address: Address) => (requests: ReadonlyArray<Request>, block: BlockId, placed: boolean) => Effect.Effect<readonly import("effect/Exit").Exit<`0x${string}`, RevertUnknown>[] | undefined, AbiError | Error, Transport>;

// named above: call/batching/batching
export declare const batching: (options?: Batching) => Layer.Layer<Reader>;
export type { Batching };

// named above: call/batching/known
export type Id = Effect.Effect<number, Error, Transport>;

// named above: call/batching/memory
export interface Memory {
  absentUntil: bigint | undefined;
  overrides: boolean | undefined;
  arbos: boolean | undefined;
  paid: boolean | undefined;
}

// named above: call/batching/outcome
export type Outcome = Exit.Exit<Hex, RevertUnknown | Error>;

// named above: call/cache/caching
export interface Rule {
  readonly fn: Any;
  readonly caching: FunctionCaching<never, never> | false;
}
export interface Caching<E = never, R = never> {
  readonly capacity?: number | undefined;
  readonly shared?: boolean | undefined;
  readonly store?: Effect.Effect<Store, E, R> | undefined;
  readonly functions?: ReadonlyArray<Rule> | undefined;
}
export declare const rule: <A, E, F>(fn: Fn<string, any, A, E, "view" | "pure", F>, caching: FunctionCaching<A, Failure<E, F>> | false) => Rule;
export declare const caching: {
  <E = never, R = never>(options: Caching<E, R>): Layer.Layer<never, E, Exclude<R, Scope.Scope>>;
  (off: false): Layer.Layer<never>;
};
export declare const cacheOf: <A, E, F>(fn: Fn<string, any, A, E, "view" | "pure", F>) => Effect.Effect<Cache.Cache<string, A, RevertUnknown | AbiError | F | Error, Transport | Reader>, never, Transport>;
type Unknown<O, Of extends string> = { readonly [K in Exclude<keyof O, keyof ReadOptions>]: unknown extends O[K] ? never : K extends "blockNumber" | "blockTag" | "blockHash" ? `\`${K}\` is no option of ${Of}: give \`block\`` : K extends "account" ? `\`account\` is no option of ${Of}: give \`from\`` : `\`${K & string}\` is no option of ${Of}`; };
export declare const cacheKey: <A, E, F, O extends ReadOptions & Unknown<O, "Call.cacheKey"> = ReadOptions>(call: View<A, E, F>, options?: O) => Effect.Effect<string, AbiError | F>;
export declare const forget: <A, E, F, O extends ReadOptions & Unknown<O, "Call.forget"> = ReadOptions>(call: View<A, E, F>, options?: O) => Effect.Effect<void, AbiError | F, Transport>;

// named above: call/cache/configuration
export interface Store {
  readonly get: (key: string) => Effect.Effect<string | null | undefined, unknown>;
  readonly set: (key: string, value: string, timeToLive: Duration.Duration) => Effect.Effect<void, unknown>;
  readonly remove?: ((key: string) => Effect.Effect<void, unknown>) | undefined;
}
export interface FunctionCaching<A, E> {
  readonly capacity?: number | undefined;
  readonly shared?: boolean | undefined;
  readonly timeToLive?: Duration.Input | ((exit: Exit.Exit<A, E>) => Duration.Input) | undefined;
  readonly store?: boolean | undefined;
}
export type TimeToLive = Duration.Input | ((exit: Exit.Exit<unknown, unknown>) => Duration.Input);
export type Sink = (request: Request) => Effect.Effect<Hex, RevertUnknown | Error, Transport>;
export interface Dehydrated {
  readonly [key: string]: {
    readonly answer: string;
    readonly at?: number;
    readonly until?: number;
  };
}

// named above: call/cache/dehydrate
export declare const dehydrate: Effect.Effect<Dehydrated>;
export declare const recorded: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<[dehydrated: Dehydrated, result: A], E, R>;

// named above: call/cache/hydrate
export declare const hydrate: (dehydrated: Dehydrated) => Effect.Effect<void>;

// named above: call/ccip/ccipRead
export declare const ccipRead: (options?: CcipRead) => Layer.Layer<Reader, never, Reader | HttpClient.HttpClient>;
export type { CcipRead };

// named above: call/complete
export type How = Omit<Reader, "read">;
export declare const reader: (how: How) => Layer.Layer<Reader>;

// named above: call/directly
export declare const direct: Layer.Layer<Reader>;

// named above: call/failed
export interface Failed {
  readonly to: Address | undefined;
  readonly function: string;
  readonly args: ReadonlyArray<unknown>;
}
export declare const callOf: (error: unknown) => Option.Option<Failed>;
export declare const contractTags: readonly ["AbiError", "RevertReason", "RevertPanic", "RevertUnknown"];

// named above: call/state
export declare const blockNumber: Read<bigint>;
export declare const timestamp: Read<bigint>;
export declare const chainId: Read<number>;
export declare const baseFee: Read<bigint>;
export declare const gasLimit: Read<bigint>;
export declare const balance: (account: Address) => Read<bigint>;
export declare const blockHash: (block: bigint) => Read<Hash>;

// named above: call/stateReads
export interface Node {
  readonly memory: Memory;
  readonly id: Id | undefined;
  readonly aggregate: ReturnType<typeof aggregateOf>;
  readonly refusalAt: (block: BlockId) => ReturnType<typeof refusalAt>;
  readonly carried: (calls: ReadonlyArray<Request>, block: BlockId) => Effect.Effect<ReadonlyArray<Outcome>, never, Transport>;
}
export interface StateReads {
  readonly plain: (state: State, block: BlockId) => Effect.Effect<Hex, RevertUnknown | Error, Transport>;
  readonly beside: (node: Node, reads: ReadonlyArray<Request>, block: BlockId) => Effect.Effect<ReadonlyArray<Outcome>, never, Transport>;
  readonly overridden: (node: Node, read: Request) => Effect.Effect<Outcome, never, Transport>;
}
export declare const reads: StateReads;

// named above: call/suffix
export declare const suffix: (bytes: Hex) => <C extends Call<any, any, any>>(call: C) => C;
export declare const attribution: (codes: ReadonlyArray<string>) => Effect.Effect<Hex, AbiError>;

// named above: chain/at
export declare const at: (time: DateTime.DateTime) => Effect.Effect<Head, BlockNotFound | Error, Transport>;

// named above: chain/errors
declare const BlockNotFound_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "BlockNotFound";
} & Readonly<A>;
export declare class BlockNotFound extends BlockNotFound_base<{
  readonly reason: {
    readonly _tag: "BeforeFirst";
    readonly first: Head;
  } | {
    readonly _tag: "NotYet";
    readonly latest: Head;
  } | {
    readonly _tag: "Unavailable";
    readonly oldest: Head;
  };
  readonly message: string;
}> {}

// named above: chain/retry
export declare const Retry: Context.Reference<Schedule.Schedule<unknown, Error> | undefined>;

// named above: chains/anvil
export declare const anvil: Chain;

// named above: chains/apeChain
export declare const apeChain: Chain;

// named above: chains/arbitrum
export declare const arbitrum: Chain;

// named above: chains/arbitrumSepolia
export declare const arbitrumSepolia: Chain;

// named above: chains/arc
export declare const arc: Chain;

// named above: chains/arcTestnet
export declare const arcTestnet: Chain;

// named above: chains/aurora
export declare const aurora: Chain;

// named above: chains/avalanche
export declare const avalanche: Chain;

// named above: chains/avalancheFuji
export declare const avalancheFuji: Chain;

// named above: chains/base
export declare const base: OpStack;

// named above: chains/baseSepolia
export declare const baseSepolia: OpStack;

// named above: chains/berachain
export declare const berachain: Chain;

// named above: chains/berachainBepolia
export declare const berachainBepolia: Chain;

// named above: chains/bsc
export declare const bsc: Chain;

// named above: chains/bscTestnet
export declare const bscTestnet: Chain;

// named above: chains/celo
export declare const celo: Chain;

// named above: chains/celoSepolia
export declare const celoSepolia: Chain;

// named above: chains/citrea
export declare const citrea: Chain;

// named above: chains/coreDao
export declare const coreDao: Chain;

// named above: chains/cronos
export declare const cronos: Chain;

// named above: chains/etherlink
export declare const etherlink: Chain;

// named above: chains/flare
export declare const flare: Chain;

// named above: chains/flowMainnet
export declare const flowMainnet: Chain;

// named above: chains/fluent
export declare const fluent: Chain;

// named above: chains/fraxtal
export declare const fraxtal: Chain;

// named above: chains/gnosis
export declare const gnosis: Chain;

// named above: chains/gnosisChiado
export declare const gnosisChiado: Chain;

// named above: chains/hoodi
export declare const hoodi: Chain;

// named above: chains/hyperEvm
export declare const hyperEvm: Chain;

// named above: chains/immutableZkEvm
export declare const immutableZkEvm: Chain;

// named above: chains/injective
export declare const injective: Chain;

// named above: chains/ink
export declare const ink: OpStack;

// named above: chains/inkSepolia
export declare const inkSepolia: OpStack;

// named above: chains/kaia
export declare const kaia: Chain;

// named above: chains/katana
export declare const katana: Chain;

// named above: chains/kava
export declare const kava: Chain;

// named above: chains/linea
export declare const linea: Chain;

// named above: chains/lineaSepolia
export declare const lineaSepolia: Chain;

// named above: chains/mainnet
export declare const mainnet: Chain;

// named above: chains/manta
export declare const manta: Chain;

// named above: chains/mantle
export declare const mantle: Chain;

// named above: chains/mantleSepoliaTestnet
export declare const mantleSepoliaTestnet: Chain;

// named above: chains/megaeth
export declare const megaeth: OpStack;

// named above: chains/monad
export declare const monad: Chain;

// named above: chains/monadTestnet
export declare const monadTestnet: Chain;

// named above: chains/morph
export declare const morph: Chain;

// named above: chains/opBNB
export declare const opBNB: Chain;

// named above: chains/optimism
export declare const optimism: OpStack;

// named above: chains/optimismSepolia
export declare const optimismSepolia: OpStack;

// named above: chains/plasma
export declare const plasma: Chain;

// named above: chains/plasmaTestnet
export declare const plasmaTestnet: Chain;

// named above: chains/polygon
export declare const polygon: Chain;

// named above: chains/polygonAmoy
export declare const polygonAmoy: Chain;

// named above: chains/pulsechain
export declare const pulsechain: Chain;

// named above: chains/rise
export declare const rise: OpStack;

// named above: chains/robinhood
export declare const robinhood: Chain;

// named above: chains/robinhoodTestnet
export declare const robinhoodTestnet: Chain;

// named above: chains/ronin
export declare const ronin: Chain;

// named above: chains/rootstock
export declare const rootstock: Chain;

// named above: chains/scroll
export declare const scroll: Chain;

// named above: chains/sei
export declare const sei: Chain;

// named above: chains/sepolia
export declare const sepolia: Chain;

// named above: chains/soneium
export declare const soneium: OpStack;

// named above: chains/soneiumMinato
export declare const soneiumMinato: OpStack;

// named above: chains/sonic
export declare const sonic: Chain;

// named above: chains/sonicTestnet
export declare const sonicTestnet: Chain;

// named above: chains/stable
export declare const stable: Chain;

// named above: chains/stableTestnet
export declare const stableTestnet: Chain;

// named above: chains/taiko
export declare const taiko: Chain;

// named above: chains/unichain
export declare const unichain: OpStack;

// named above: chains/unichainSepolia
export declare const unichainSepolia: OpStack;

// named above: chains/worldchain
export declare const worldchain: OpStack;

// named above: chains/worldchainSepolia
export declare const worldchainSepolia: OpStack;

// named above: chains/xLayer
export declare const xLayer: Chain;

// named above: chains/zora
export declare const zora: OpStack;

// named above: chains/zoraSepolia
export declare const zoraSepolia: OpStack;

// named above: contract/internal/function
export declare const TypeId = "~@ethect/core/Fn";
export interface Outputs<out F = unknown> {
  readonly types: ReadonlyArray<Type<any, F>>;
  readonly result: (values: ReadonlyArray<unknown>) => unknown;
  readonly values: (result: unknown) => ReadonlyArray<unknown>;
  readonly names?: ReadonlyArray<string>;
  readonly refused: AbiError | undefined;
  readonly empty?: unknown;
  readonly decode?: (data: Hex, to: Address | undefined) => Result.Result<unknown, Failed>;
  readonly encode?: (result: unknown) => Result.Result<Hex, Failed>;
}
export type Ask = (request: Request, sink: Sink, memory: Remembering | undefined) => Effect.Effect<Hex, unknown, Transport>;
export interface Remembering {
  readonly cache: {
    readonly capacity: number;
  };
}
export interface Rules {
  readonly cache?: {
    readonly capacity?: number | undefined;
    readonly timeToLive?: unknown;
  } | undefined;
  readonly gas?: bigint | undefined;
  readonly sideEffects?: false | undefined;
  readonly store?: false | undefined;
  readonly kept?: ((timeToLive: TimeToLive | undefined) => TimeToLive | undefined) | undefined;
  readonly errors?: ReadonlyArray<Any>;
}
export interface Definition<out F = unknown> {
  readonly known: Pick<Signature, "text" | "selector">;
  readonly inputs: ReadonlyArray<Type<any, F>>;
  readonly outputs: Outputs<F>;
  readonly errors: ReadonlyArray<Any>;
  readonly rules: Rules;
  readonly ask?: Ask | undefined;
}

// named above: contract/internal/optional
export declare const optional: <Name extends string, Args extends ReadonlyArray<unknown>, A, E, M extends Reading, T>(fn: Fn<Name, Args, A, E, M, T>) => Fn<Name, Args, Option.Option<A>, E, M, T>;

// named above: contract/internal/schema
export type Schemable = Declared<any> | typeof AbiError | typeof EvReplaced | typeof RevertReason | typeof RevertPanic | typeof RevertUnknown | typeof SignerError | typeof SignerRejected | typeof DelegationSkipped | typeof BlobError | typeof RpcError | typeof TransportError | typeof CodecError | typeof Reverted | typeof TxUnexplained | typeof TxDropped | typeof TxLost | typeof TxUnsupported | typeof TxNoContract | typeof TxPartial | typeof TransportUnknownChain | typeof EnsError | typeof SafeAppError | typeof SafeError | typeof SafeQueueError;
export declare const schema: <C extends Schemable>(error: C) => Schema.Codec<InstanceType<C>, {
  readonly _tag: string;
}>;

// named above: contract/internal/signature
export declare class Signature {
  #private;
  readonly text: string;
  constructor(name: string, types: ReadonlyArray<Type<any, any>>);
  get topic(): Hash;
  get selector(): Hex;
}

// named above: crypto/errors
declare const SignatureError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SignatureError";
} & Readonly<A>;
export declare class SignatureError extends SignatureError_base<{
  readonly reason: {
    readonly _tag: "InvalidSignature";
  } | {
    readonly _tag: "MissingParity";
  } | {
    readonly _tag: "NoSigner";
  } | {
    readonly _tag: "InvalidMessage";
  };
  readonly message: string;
}> {}
declare const RlpError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RlpError";
} & Readonly<A>;
export declare class RlpError extends RlpError_base<{
  readonly reason: {
    readonly _tag: "InvalidItem";
  } | {
    readonly _tag: "InvalidBytes";
  } | {
    readonly _tag: "TooDeep";
  };
  readonly message: string;
}> {}
declare const TransactionError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TransactionError";
} & Readonly<A>;
export declare class TransactionError extends TransactionError_base<{
  readonly reason: {
    readonly _tag: "UnsupportedType";
  } | {
    readonly _tag: "InvalidField";
  } | {
    readonly _tag: "InvalidBytes";
  };
  readonly message: string;
}> {}
declare const TypedDataError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TypedDataError";
} & Readonly<A>;
export declare class TypedDataError extends TypedDataError_base<{
  readonly reason: {
    readonly _tag: "InvalidDefinition";
  } | {
    readonly _tag: "InvalidDomain";
  } | {
    readonly _tag: "InvalidValue";
  };
  readonly message: string;
}> {}

// named above: delegation/errors
declare const DelegationSkipped_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "DelegationSkipped";
} & Readonly<A>;
export declare class DelegationSkipped extends DelegationSkipped_base<{
  readonly reason: {
    readonly _tag: "Chain";
  } | {
    readonly _tag: "Nonce";
  } | {
    readonly _tag: "Code";
  } | {
    readonly _tag: "Delegate";
  } | {
    readonly _tag: "Signature";
  };
  readonly authority?: Address;
  readonly message: string;
}> {}

// named above: deploy/define
export type Payability = "payable" | "nonpayable";
export interface Deploy<Args extends ReadonlyArray<unknown>, E, M extends Payability = "nonpayable", F = never> {
  (...args: Args): Creation<E, M, F>;
  readonly bytecode: string;
  readonly signature: string;
  readonly mutability: M;
}

// named above: deploy/deployed
declare const NotDeployed_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "NotDeployed";
} & Readonly<A>;
export declare class NotDeployed extends NotDeployed_base<{
  readonly at?: Address;
  readonly receipt?: Receipt;
  readonly message: string;
}> {}
export declare const deployed: (receipt: Receipt) => Effect.Effect<Address, NotDeployed>;
export declare const find: <F>(deployment: Deterministic<any, any, F>) => Effect.Effect<Address, NotDeployed | AbiError | F | Error, Transport>;

// named above: deploy/deterministic
export interface Deterministic<out E, out M extends Payability = "nonpayable", out F = never> extends Write<Address, E | AlreadyDeployed, M, F> {
  readonly data: Data<Address, E | AlreadyDeployed, M, F> & {
    readonly bytecode: string;
    readonly salt: Hex;
  };
}
export declare const deterministic: (salt: Hex) => <E, M extends Payability, F>(deployment: Creation<E, M, F>) => Deterministic<E, M, F>;
export declare const address: <F>(deployment: Deterministic<any, any, F>) => Effect.Effect<Address, AbiError | F>;

// named above: deploy/explain
export declare const factory: Address;
declare const AlreadyDeployed_base: Class<"AlreadyDeployed", {
  readonly at: Address;
}>;
export declare class AlreadyDeployed extends AlreadyDeployed_base {
  get message(): string;
}

// named above: ens/avatar/uri
export interface Gateways {
  readonly ipfs?: string | undefined;
  readonly arweave?: string | undefined;
}

// named above: ens/records
declare const EACUnauthorizedAccountRoles_base: Class<"EACUnauthorizedAccountRoles", {
  readonly account: Address;
  readonly resource: bigint;
  readonly roleBitmap: bigint;
}>;
export declare class EACUnauthorizedAccountRoles extends EACUnauthorizedAccountRoles_base {}
export interface Resolver {
  readonly address: Address;
  readonly takes: "node" | "name" | "nothing";
  readonly multicall: boolean;
}
type Write<A = void> = Write$1<A, InstanceType<typeof EACUnauthorizedAccountRoles>>;
export interface Changes {
  readonly address?: Address | undefined;
  readonly text?: {
    readonly [key: string]: string | undefined;
  } | undefined;
}
export interface Records {
  readonly resolver: Address;
  readonly setText: (key: string, value: string) => Write;
  readonly setAddress: (address: Address) => Write;
  readonly set: (changes: Changes) => ReadonlyArray<Write<unknown>>;
}

// named above: ens/resolving
export interface Resolving {
  readonly resolver: Address;
  readonly read: <A, E>(call: View<A, E>) => Effect.Effect<A, E | Error | EnsError>;
  readonly attempt: <A, E>(call: Write<A, E>, account: Address) => Effect.Effect<A, E | Error>;
  readonly chainId: Effect.Effect<number, Error$1>;
  readonly servers: Servers;
  readonly gateways: Gateways;
}
export declare const RESOLVING: unique symbol;
export interface Made {
  readonly [RESOLVING]: Resolving;
}

// named above: erc4337/account/coinbase
export type CoinbaseOwner = Address | Credential;
export interface CoinbaseOptions {
  readonly owners?: ReadonlyArray<CoinbaseOwner>;
  readonly nonce?: bigint;
  readonly version?: "1" | "1.1";
  readonly existing?: {
    readonly address: Address;
    readonly ownerIndex: number;
  };
}
export declare const coinbase: (options?: CoinbaseOptions & {
  readonly owner?: Address;
}) => Effect.Effect<SmartAccount, SignerError, Digests>;
export declare const coinbasePasskey: (credential: Credential, options?: CoinbaseOptions) => Effect.Effect<SmartAccount, SignerError, Passkey>;

// named above: erc4337/account/eip7702
export interface Eip7702Options {
  readonly entryPoint: EntryPoint;
  readonly owner?: Address | undefined;
}
export declare const eip7702: (delegate: Delegate, options: Eip7702Options) => Effect.Effect<SmartAccount, SignerError, Signer | Authorizer>;

// named above: erc4337/account/nested
export interface NestedOptions {
  readonly owner?: Address | undefined;
}
export interface Nested {
  readonly signMessage: (message: Hex) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex, SignerRejected | SignerError>;
}
export declare const nested: (signer: Signer["Service"], domain: Domain, { owner }?: NestedOptions) => Nested;
export declare const hashNestedMessage: (domain: Domain, message: Hex) => Effect.Effect<Hash, TypedDataError>;
export declare const hashNestedTypedData: (domain: Domain, data: TypedData) => Effect.Effect<Hash, TypedDataError>;

// named above: erc4337/account/signer
export declare const signer: <E, R>(account: Effect.Effect<SmartAccount, E, R>, options?: Options) => Layer.Layer<Signer | Sender, E | SignerError, R | Bundler | Transport>;
export declare const sponsored: <E, R>(account: Effect.Effect<SmartAccount, E, R>, options?: Options) => Layer.Layer<Signer | Sender, E | SignerError, R | Bundler | Paymaster | Transport>;

// named above: erc4337/account/simple7702
export interface Simple7702Options {
  readonly owner?: Address;
  readonly version?: "0.8" | "0.9";
}
export declare const simple7702Delegated: (options?: Simple7702Options) => Effect.Effect<SmartAccount, SignerError, Signer>;
export declare const simple7702: (options?: Simple7702Options) => Effect.Effect<SmartAccount, SignerError, Signer | Authorizer>;

// named above: erc4337/bundler/fees
export declare const pimlicoFees: Fees;
export declare const rundlerFees: Fees;
export declare const nodeFees: Fees;

// named above: erc4337/bundler/service
declare const Bundler_base: Context.ServiceClass<Bundler, "@ethect/core/erc4337/Bundler", {
  readonly transport: Transport["Service"];
  readonly chainId: number;
  readonly fees: Fees;
}>;
export declare class Bundler extends Bundler_base {}
export declare const ask: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, Transport> | Bundler>;

// named above: erc4337/operation/hash
export declare const hash: (operation: Unsigned, on: On) => Effect.Effect<Hash, AbiError>;
export declare const typedData: (operation: Unsigned, on: On) => Effect.Effect<TypedData, AbiError>;

// named above: erc4337/operation/logs
export declare const logs: (receipt: Receipt, operation: {
  readonly entryPoint: EntryPoint;
  readonly hash: Hash;
}) => ReadonlyArray<Log>;

// named above: erc4337/operation/pack
export declare const pack: (operation: UserOperation) => Effect.Effect<Packed, AbiError>;
export declare const unpack: (packed: Packed) => Effect.Effect<UserOperation, AbiError>;

// named above: erc4337/operation/pending
export declare const pending: (operation: UserOperation, { entryPoint, chainId }: On) => Effect.Effect<Handle, AbiError>;

// named above: erc4337/operation/prepare
export declare const prepare: <const C extends ReadonlyArray<Sendable>>(account: SmartAccount, calls: C, options?: PrepareOptions) => Effect.Effect<Unsigned, Reverted<C[number] extends (infer U) ? U extends {
  readonly data: Data<any, infer E, any, any>;
} ? E : never : never> | (C[number] extends (infer U) ? U extends {
  readonly data: Data<any, any, any, infer F>;
} ? F : never : never) | UserOperationRefused | SignerError | TxUnsupported | AbiError | Error, Bundler | Transport>;
export declare const prepareSponsored: <const C extends ReadonlyArray<Sendable>>(account: SmartAccount, calls: C, options?: PrepareOptions) => Effect.Effect<Unsigned, Reverted<C[number] extends (infer U) ? U extends {
  readonly data: Data<any, infer E, any, any>;
} ? E : never : never> | (C[number] extends (infer U) ? U extends {
  readonly data: Data<any, any, any, infer F>;
} ? F : never : never) | UserOperationRefused | SignerError | TxUnsupported | AbiError | Error, Bundler | Paymaster | Transport>;

// named above: erc4337/operation/refused
export type Reason = {
  readonly _tag: "CannotPay";
} | {
  readonly _tag: "Signature";
} | {
  readonly _tag: "Nonce";
} | {
  readonly _tag: "Deployment";
} | {
  readonly _tag: "Validation";
} | {
  readonly _tag: "Expired";
} | {
  readonly _tag: "Paymaster";
} | {
  readonly _tag: "Gas";
} | {
  readonly _tag: "Fees";
} | {
  readonly _tag: "Rules";
} | {
  readonly _tag: "Other";
};
declare const UserOperationRefused_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "UserOperationRefused";
} & Readonly<A>;
export declare class UserOperationRefused extends UserOperationRefused_base<{
  readonly reason: Reason;
  readonly message: string;
  readonly code?: string;
  readonly data?: Hex;
  readonly cause?: RpcError;
}> {}
export declare const reasonOf: (error: SignerError) => Option.Option<UserOperationRefused>;

// named above: erc4337/operation/send
type Failure = UserOperationRefused | AbiError | Error;
export declare const send: (pending: Pending) => Effect.Effect<Handle, Failure | SignerError, Bundler | Transport>;

// named above: erc4337/operation/sign
export declare const sign: (account: SmartAccount, operation: Unsigned) => Effect.Effect<UserOperation, SignerRejected | SignerError | AbiError, Bundler>;

// named above: erc4337/passkey/browser
export declare const browser: Layer.Layer<Passkey>;

// named above: erc4337/passkey/exists
declare const PasskeyExists_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "PasskeyExists";
} & Readonly<A>;
export declare class PasskeyExists extends PasskeyExists_base<{
  readonly message: string;
}> {}

// named above: erc4337/passkey/service
declare const Passkey_base: Context.ServiceClass<Passkey, "@ethect/core/erc4337/Passkey", {
  readonly create: (options: CreateOptions) => Effect.Effect<Credential, PasskeyExists | SignerRejected | SignerError>;
  readonly pick: (options: PickOptions) => Effect.Effect<Pick<Credential, "id" | "rpId">, SignerRejected | SignerError>;
  readonly sign: (credential: Credential, challenge: Hex) => Effect.Effect<Assertion, SignerRejected | SignerError>;
}>;
export declare class Passkey extends Passkey_base {}

// named above: errors/AbiError
declare const AbiError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "AbiError";
} & Readonly<A>;
export declare class AbiError extends AbiError_base<{
  readonly reason: {
    readonly _tag: "OutOfRange";
  } | {
    readonly _tag: "InvalidValue";
  } | {
    readonly _tag: "InvalidData";
  } | {
    readonly _tag: "NoData";
  } | {
    readonly _tag: "InvalidDefinition";
  } | {
    readonly _tag: "NotFound";
  };
  readonly message: string;
}> {}

// named above: events/Source
export interface Asked {
  readonly address?: Address | ReadonlyArray<Address>;
  readonly topics: ReadonlyArray<Hex | ReadonlyArray<Hex> | null>;
  readonly fromBlock: bigint;
}
export type Source = Source$1;
export declare const Source: Context.Reference<Source>;

// named above: events/errors
declare const EvReplaced_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "EvReplaced";
} & Readonly<A>;
export declare class EvReplaced extends EvReplaced_base<{
  readonly message: string;
}> {}

// named above: events/logs
type Unknown<O, Known> = { readonly [K in Exclude<keyof O, Known>]: unknown extends O[K] ? never : K extends "blockHash" ? "`blockHash` is no option of Ev.logs: give { blockHash } to `fromBlock` and to `toBlock`" : K extends "after" | "confirmations" | "interval" | "retry" ? `\`${K}\` is no option of Ev.logs: Ev.pages takes it` : `\`${K & string}\` is no option of Ev.logs`; };
export declare const logs: <const E extends Events, O extends Filter<E> & Unknown<O, keyof Filter<E>> = Filter<E>>(events: E, filter?: O) => Effect.Effect<ReadonlyArray<Of<E>>, Error | AbiError | FilterError<E>, Transport>;

// named above: events/pages
type Unknown<O, Known> = { readonly [K in Exclude<keyof O, Known>]: unknown extends O[K] ? never : K extends "pollingInterval" ? "`pollingInterval` is no option of Ev.pages: give `interval`" : `\`${K & string}\` is no option of Ev.pages`; };
export declare const pages: <const E extends Events, O extends PagesOptions<E> & Unknown<O, keyof PagesOptions<E>> = PagesOptions<E>>(events: E, options?: O) => Stream.Stream<Page<E>, Error | EvReplaced | AbiError | FilterError<E>, Transport>;

// named above: events/sources/filter
export declare const filter: Source;

// named above: events/sources/polling
export declare const polling: Source;

// named above: events/sources/subscription
export declare const subscription: Source;

// named above: events/watch
type Unknown<O, Known> = { readonly [K in Exclude<keyof O, Known>]: unknown extends O[K] ? never : K extends "toBlock" | "after" ? `\`${K}\` is no option of Ev.watch: Ev.pages takes it` : K extends "pollingInterval" ? "`pollingInterval` is no option of Ev.watch: give `interval`" : `\`${K & string}\` is no option of Ev.watch`; };
export declare const watch: <const E extends Events, O extends WatchOptions<E> & Unknown<O, keyof WatchOptions<E>> = WatchOptions<E>>(events: E, options?: O) => Stream.Stream<Of<E>, Error | EvReplaced | AbiError | FilterError<E>, Transport>;

// named above: internal/abi
export type Solidity<F> = { readonly [K in keyof F]: K extends number | `${number}` ? "A field is named by a Solidity identifier" : F[K]; };
export type TypeOf<F> = { readonly [K in keyof F]: F[K] extends Type<infer T, any> ? T : never; } & {};
type Free<F, Name extends string = "message_"> = Name extends keyof F ? Free<F, `${Name}_`> : Name;
export type ErrorFieldsOf<F> = { readonly [K in keyof F as K extends "message" ? F[K] extends Reference<infer T, any> ? string extends T ? K : Free<F> : Free<F> : K extends "_tag" ? never : K]: F[K] extends Type<infer T, any> ? T : never; } & {};
export type Values<Items> = { readonly [I in keyof Items]: Items[I] extends Type<infer T, any> ? T : never; };
export type ErrorOf<Types> = Types extends ReadonlyArray<infer Item> ? ErrorOfType<Item> : ErrorOfType<Types[keyof Types]>;
type ErrorOfType<T> = T extends Type<any, infer E> ? E : never;
export type IndexedOf<F> = { readonly [K in keyof F as F[K] extends Indexed<any, any> ? K : never]: F[K]; } & {};

// named above: internal/abiError
export type Tag = AbiError["reason"]["_tag"];

// named above: internal/calls
export type Constructors = ReadonlyArray<new (value: any) => unknown>;

// named above: internal/chainId
export declare const chainId: Effect.Effect<number, Error, Transport>;

// named above: internal/client
type Request = HttpClientRequest.HttpClientRequest;
export interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly elsewhere: string | undefined;
  readonly text: string;
}
export interface Sent {
  times: number;
  secrets?: () => Readonly<Record<string, Redacted.Redacted<string>>>;
}
export type Ask = <E = never>(request: Request, read?: (response: HttpClientResponse) => Effect.Effect<string, HttpClientError | E>, sent?: Sent) => Effect.Effect<Answer, HttpClientError | E>;

// named above: internal/codec
export type Codec = Schema.Codec<any, any, never, never>;
export type Ordered<Params extends ReadonlyArray<Codec>, Optional = false> = Params extends readonly [infer Head extends Codec, ...infer Tail extends ReadonlyArray<Codec>] ? Head["~type.optionality"] extends "optional" ? Ordered<Tail, true> : Optional extends true ? "A required param cannot follow an optional one" : Ordered<Tail> : unknown;

// named above: internal/ensError
declare const EnsError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "EnsError";
} & Readonly<A>;
export declare class EnsError extends EnsError_base<{
  readonly reason: {
    readonly _tag: "InvalidName";
  } | {
    readonly _tag: "Gateway";
  } | {
    readonly _tag: "Resolver";
  };
  readonly message: string;
}> {}

// named above: internal/http
type Asking = (attributes: Record<string, string | number>) => Ask;
type InPlace = <A, E>(work: Effect.Effect<A, E>) => Effect.Effect<A, E>;
export interface Servers {
  readonly ask: Asking;
  readonly following: Asking;
  readonly inPlace: InPlace;
  readonly hosts: ReadonlyArray<string> | undefined;
}

// named above: internal/names
export type _ = unknown;
export type Unnamed = ReadonlyArray<unknown> & {};
type Shape<Tuple> = { readonly [Index in keyof Tuple]: _; };
export type Named<Args extends ReadonlyArray<unknown>, Names extends ReadonlyArray<unknown>> = number extends Names["length"] ? Args : { [Index in keyof Names]: Index extends keyof Args ? Required<Args>[Index] : never; };
export type Matching<Args, Names extends ReadonlyArray<unknown>> = number extends Names["length"] ? unknown : [Shape<Args>, Shape<Names>] extends [Shape<Names>, Shape<Args>] ? unknown : "The names are not those of the params";
export type Defined<Names extends ReadonlyArray<unknown>, Inputs, Definition> = number extends Names["length"] ? [definition?: Definition] : Names extends readonly [] ? [definition?: Definition] : [definition: Definition & {
  readonly inputs: Inputs;
}];

// named above: internal/overload
export type Definition = ((...args: any) => unknown) & {
  readonly params: Codec;
};
export type Overloads<Variants> = Variants extends readonly [infer Head, ...infer Tail] ? (Head extends ((...args: infer Args) => infer Return) ? (...args: Args) => Return : never) & Overloads<Tail> : unknown;

// named above: internal/rpcCodes
export declare const codes: {
  readonly ParseError: -32700;
  readonly InvalidRequest: -32600;
  readonly MethodNotFound: -32601;
  readonly InvalidParams: -32602;
  readonly InternalError: -32603;
  readonly InvalidInput: -32000;
  readonly ResourceNotFound: -32001;
  readonly ResourceUnavailable: -32002;
  readonly TransactionRejected: -32003;
  readonly MethodNotSupported: -32004;
  readonly LimitExceeded: -32005;
  readonly JsonRpcVersionNotSupported: -32006;
  readonly ExecutionError: -32015;
  readonly ExecutionTimeout: -32016;
  readonly NonceTooLow: -38010;
  readonly NonceTooHigh: -38011;
  readonly BaseFeeTooLow: -38012;
  readonly IntrinsicGasTooLow: -38013;
  readonly InsufficientFunds: -38014;
  readonly BlockGasLimitExceeded: -38015;
  readonly BlockNumberNotIncreasing: -38020;
  readonly BlockTimestampNotIncreasing: -38021;
  readonly MovePrecompileToSelf: -38022;
  readonly SenderNotEoa: -38024;
  readonly MaxInitCodeSizeExceeded: -38025;
  readonly ClientLimitExceeded: -38026;
  readonly TransactionNotMinedInTime: 4;
  readonly TransactionNotReady: 5;
  readonly NonceGap: 6;
  readonly UserRejectedRequest: 4001;
  readonly Unauthorized: 4100;
  readonly UnsupportedMethod: 4200;
  readonly Disconnected: 4900;
  readonly ChainDisconnected: 4901;
  readonly UnrecognizedChain: 4902;
  readonly PrunedHistoryUnavailable: 4444;
  readonly UnsupportedNonOptionalCapability: 5700;
  readonly UnsupportedChainId: 5710;
  readonly DuplicateId: 5720;
  readonly UnknownBundleId: 5730;
  readonly BundleTooLarge: 5740;
  readonly AtomicReadyWalletRejectedUpgrade: 5750;
  readonly AtomicityNotSupported: 5760;
  readonly EntryPointRejected: -32500;
  readonly PaymasterRejected: -32501;
  readonly ForbiddenOpcode: -32502;
  readonly OperationExpired: -32503;
  readonly Throttled: -32504;
  readonly StakeTooLow: -32505;
  readonly AggregatorNotSupported: -32506;
  readonly OperationSignatureInvalid: -32507;
  readonly PaymasterDepositTooLow: -32508;
};

// named above: internal/safeAppError
declare const SafeAppError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SafeAppError";
} & Readonly<A>;
export declare class SafeAppError extends SafeAppError_base<{
  readonly reason: {
    readonly _tag: "Outside";
  } | {
    readonly _tag: "NoAnswer";
  } | {
    readonly _tag: "Refused";
    readonly answer?: string;
  } | {
    readonly _tag: "Unreadable";
  };
  readonly message: string;
  readonly cause?: CodecError;
}> {}

// named above: internal/safeError
declare const SafeError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SafeError";
} & Readonly<A>;
export declare class SafeError extends SafeError_base<{
  readonly reason: {
    readonly _tag: "NotASafe";
  } | {
    readonly _tag: "NotAnOwner";
  } | {
    readonly _tag: "Contract";
  } | {
    readonly _tag: "Mismatch";
  } | {
    readonly _tag: "Signature";
  } | {
    readonly _tag: "NotEnough";
  } | {
    readonly _tag: "Nonce";
  } | {
    readonly _tag: "Refund";
  } | {
    readonly _tag: "NoMultiSend";
  } | {
    readonly _tag: "Setup";
  } | {
    readonly _tag: "Unreadable";
  };
  readonly message: string;
}> {}
declare const SafeQueueError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SafeQueueError";
} & Readonly<A>;
export declare class SafeQueueError extends SafeQueueError_base<{
  readonly reason: {
    readonly _tag: "Unauthorized";
  } | {
    readonly _tag: "RateLimited";
    readonly retryAt?: DateTime.Utc;
  } | {
    readonly _tag: "NotFound";
  } | {
    readonly _tag: "LogsMissing";
    readonly executions: number;
  } | {
    readonly _tag: "Refused";
  } | {
    readonly _tag: "Unavailable";
  } | {
    readonly _tag: "Unreadable";
  };
  readonly message: string;
  readonly mayHaveIt?: boolean;
  readonly cause?: CodecError;
}> {}

// named above: keystore/errors
declare const KeystoreError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "KeystoreError";
} & Readonly<A>;
export declare class KeystoreError extends KeystoreError_base<{
  readonly reason: {
    readonly _tag: "InvalidFile";
  } | {
    readonly _tag: "Unsupported";
  } | {
    readonly _tag: "TooCostly";
  } | {
    readonly _tag: "WrongPassword";
  } | {
    readonly _tag: "AddressMismatch";
  } | {
    readonly _tag: "InvalidKey";
  };
  readonly message: string;
}> {}

// named above: mnemonic/errors
declare const MnemonicError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "MnemonicError";
} & Readonly<A>;
export declare class MnemonicError extends MnemonicError_base<{
  readonly reason: {
    readonly _tag: "WordCount";
  } | {
    readonly _tag: "UnknownWord";
  } | {
    readonly _tag: "Checksum";
  } | {
    readonly _tag: "InvalidSeed";
  } | {
    readonly _tag: "InvalidPath";
  } | {
    readonly _tag: "InvalidExtendedKey";
  } | {
    readonly _tag: "Hardened";
  };
  readonly message: string;
}> {}

// named above: op-stack/deposit/errors
declare const DepositMissing_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "DepositMissing";
} & Readonly<A>;
export declare class DepositMissing extends DepositMissing_base<{
  readonly chainId: number;
}> {
  get message(): string;
}
declare const DepositUndelivered_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "DepositUndelivered";
} & Readonly<A>;
export declare class DepositUndelivered extends DepositUndelivered_base<{
  readonly messageHash: Hash;
  readonly receipts: ReadonlyArray<Receipt>;
}> {
  get message(): string;
}

// named above: op-stack/deposit/transactions
export interface Transaction {
  readonly type: "0x7e";
  readonly hash: Hash;
  readonly sourceHash: Hash;
  readonly from: Address;
  readonly to?: Address;
  readonly mint: bigint;
  readonly value: bigint;
  readonly gas: bigint;
  readonly isSystemTx: boolean;
  readonly input: Hex;
  readonly serialized: Hex;
}

// named above: op-stack/messenger
export interface Retry {
  readonly call: Call;
  readonly fields: {
    readonly gas: bigint;
  };
}

// named above: op-stack/moved
export type Moved = Moved.Ether | Moved.Token | Moved.Message;
export declare namespace Moved {
  interface Ether {
    readonly _tag: "Ether";
    readonly from: Address;
    readonly to: Address;
    readonly amount: bigint;
  }
  interface Token {
    readonly _tag: "Token";
    readonly token: Address;
    readonly remoteToken: Address;
    readonly from: Address;
    readonly to: Address;
    readonly amount: bigint;
  }
  interface Message {
    readonly _tag: "Message";
    readonly from: Address;
    readonly to?: Address;
    readonly value: bigint;
    readonly data: Hex;
  }
}

// named above: op-stack/withdrawal/errors
declare const WithdrawalUnsupported_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "WithdrawalUnsupported";
} & Readonly<A>;
export declare class WithdrawalUnsupported extends WithdrawalUnsupported_base<{
  readonly reason: {
    readonly _tag: "OldPortal";
    readonly portal: Address;
  } | {
    readonly _tag: "OtherPortal";
    readonly portal: Address;
    readonly expected: Address;
  } | {
    readonly _tag: "Unreadable";
  };
}> {
  get message(): string;
}
declare const WithdrawalNoGame_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "WithdrawalNoGame";
} & Readonly<A>;
export declare class WithdrawalNoGame extends WithdrawalNoGame_base<{
  readonly withdrawal: Hash;
  readonly games: ReadonlyArray<Game>;
}> {
  get message(): string;
}
declare const WithdrawalUndone_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "WithdrawalUndone";
} & Readonly<A>;
export declare class WithdrawalUndone extends WithdrawalUndone_base<{
  readonly withdrawal: Hash;
  readonly transaction: Hash;
  readonly without: bigint;
}> {
  get message(): string;
}

// named above: primitives/errors
declare const AmountError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "AmountError";
} & Readonly<A>;
export declare class AmountError extends AmountError_base<{
  readonly reason: {
    readonly _tag: "Empty";
  } | {
    readonly _tag: "NotANumber";
  } | {
    readonly _tag: "Negative";
  } | {
    readonly _tag: "TooManyDecimals";
  } | {
    readonly _tag: "InvalidDecimals";
  };
  readonly value: string;
  readonly message: string;
}> {}

// named above: rpc/namespaces/anvil/accounts
export declare const impersonateAccount: Method<"anvil_impersonateAccount", Schema.Tuple<readonly [wireSchema]>, Schema.Null, [address: unknown]>;
export declare const stopImpersonatingAccount: Method<"anvil_stopImpersonatingAccount", Schema.Tuple<readonly [wireSchema]>, Schema.Null, [address: unknown]>;
export declare const autoImpersonateAccount: Method<"anvil_autoImpersonateAccount", Schema.Tuple<readonly [Schema.Boolean]>, Schema.Null, [enabled: unknown]>;
export declare const impersonateSignature: Method<"anvil_impersonateSignature", Schema.Tuple<readonly [Schema.Tuple<readonly [schema$1, wireSchema]>]>, Schema.Null, [pair: unknown]>;
export declare const sendUnsignedTransaction: Method<"eth_sendUnsignedTransaction", Schema.Tuple<readonly [schema$2]>, schema, [request: unknown]>;

// named above: rpc/namespaces/anvil/blobs
export declare const getBlobByHash: Method<"anvil_getBlobByHash", Schema.Tuple<readonly [schema]>, Schema.NullOr<schema$1>, [versionedHash: unknown]>;
export declare const getBlobsByTransactionHash: Method<"anvil_getBlobsByTransactionHash", Schema.Tuple<readonly [schema]>, Schema.NullOr<Schema.$Array<schema$1>>, [hash: unknown]>;

// named above: rpc/namespaces/anvil/chain
export declare const setChainId: Method<"anvil_setChainId", Schema.Tuple<readonly [numberSchema]>, Schema.Null, [chainId: unknown]>;
export declare const setCoinbase: Method<"anvil_setCoinbase", Schema.Tuple<readonly [wireSchema]>, Schema.Null, [address: unknown]>;
export declare const setBlockGasLimit: Method<"anvil_setBlockGasLimit", Schema.Tuple<readonly [schema$1]>, Schema.Boolean, [gasLimit: unknown]>;
export declare const setMinGasPrice: Method<"anvil_setMinGasPrice", Schema.Tuple<readonly [schema$1]>, Schema.Null, [gasPrice: unknown]>;
export declare const setNextBlockBaseFeePerGas: Method<"anvil_setNextBlockBaseFeePerGas", Schema.Tuple<readonly [schema$1]>, Schema.Null, [baseFeePerGas: unknown]>;
export declare const setNextBlockPrevRandao: Method<"anvil_setNextBlockPrevRandao", Schema.Tuple<readonly [schema]>, Schema.Null, [prevRandao: unknown]>;
export declare const setNextBlockParentBeaconBlockRoot: Method<"anvil_setNextBlockParentBeaconBlockRoot", Schema.Tuple<readonly [schema]>, Schema.Null, [root: unknown]>;

// named above: rpc/namespaces/anvil/fork
export declare const setRpcUrl: Method<"anvil_setRpcUrl", Schema.Tuple<readonly [Schema.String]>, Schema.Null, [url: unknown]>;
export declare const reset: Method<"anvil_reset", Schema.Tuple<readonly [optional<Schema.Struct<{
  readonly jsonRpcUrl: optional<Schema.String>;
  readonly blockNumber: optional<schema>;
}>>]>, Schema.Null, [options?: unknown]>;

// named above: rpc/namespaces/anvil/history
export declare const snapshot: Method<"anvil_snapshot", Schema.Tuple<readonly []>, schema, readonly unknown[]>;
export declare const revert: Method<"anvil_revert", Schema.Tuple<readonly [schema]>, Schema.Boolean, [id: unknown]>;
export declare const dumpState: Method<"anvil_dumpState", Schema.Tuple<readonly [optional<Schema.Boolean>]>, schema, [preserveHistory?: unknown]>;
export declare const loadState: Method<"anvil_loadState", Schema.Tuple<readonly [schema]>, Schema.Boolean, [state: unknown]>;
export declare const rollback: Method<"anvil_rollback", Schema.Tuple<readonly [optional<numberSchema>]>, Schema.Null, [depth?: unknown]>;
export declare const reorg: Method<"anvil_reorg", Schema.Tuple<readonly [Schema.Number, Schema.$Array<Schema.Tuple<readonly [Schema.Union<readonly [schema$1, schema]>, Schema.Number]>>]>, Schema.Null, [depth: unknown, transactions: unknown]>;

// named above: rpc/namespaces/anvil/mining
export declare const getAutomine: Method<"anvil_getAutomine", Schema.Tuple<readonly []>, Schema.Boolean, readonly unknown[]>;
export declare const setAutomine: Method<"anvil_setAutomine", Schema.Tuple<readonly [Schema.Boolean]>, Schema.Null, [enabled: unknown]>;
export declare const getIntervalMining: Method<"anvil_getIntervalMining", Schema.Tuple<readonly []>, Schema.NullOr<Schema.Number>, readonly unknown[]>;
export declare const setIntervalMining: Method<"anvil_setIntervalMining", Schema.Tuple<readonly [numberSchema]>, Schema.Null, [seconds: unknown]>;
export declare const getMiningPaused: Method<"anvil_getMiningPaused", Schema.Tuple<readonly []>, Schema.Boolean, readonly unknown[]>;
export declare const setMiningPaused: Method<"anvil_setMiningPaused", Schema.Tuple<readonly [Schema.Boolean]>, Schema.Null, [paused: unknown]>;
export declare const mine: Method<"anvil_mine", Schema.Tuple<readonly [optional<numberSchema>, optional<numberSchema>]>, Schema.Null, [blocks?: unknown, interval?: unknown]>;
export declare const mineDetailed: Method<"anvil_mine_detailed", Schema.Tuple<readonly [optional<schema$1>]>, Schema.$Array<schema>, [options?: unknown]>;

// named above: rpc/namespaces/anvil/node
export declare const nodeInfo: Method<"anvil_nodeInfo", Schema.Tuple<readonly []>, schema, readonly unknown[]>;
export declare const metadata: Method<"anvil_metadata", Schema.Tuple<readonly []>, schema$1, readonly unknown[]>;
export declare const setLoggingEnabled: Method<"anvil_setLoggingEnabled", Schema.Tuple<readonly [Schema.Boolean]>, Schema.Null, [enabled: unknown]>;

// named above: rpc/namespaces/anvil/pool
export declare const dropTransaction: Method<"anvil_dropTransaction", Schema.Tuple<readonly [schema]>, Schema.NullOr<schema>, [hash: unknown]>;
export declare const dropAllTransactions: Method<"anvil_dropAllTransactions", Schema.Tuple<readonly []>, Schema.Null, readonly unknown[]>;
export declare const removePoolTransactions: Method<"anvil_removePoolTransactions", Schema.Tuple<readonly [wireSchema]>, Schema.Null, [address: unknown]>;

// named above: rpc/namespaces/anvil/state
export declare const setBalance: Method<"anvil_setBalance", Schema.Tuple<readonly [wireSchema, schema$1]>, Schema.Null, [address: unknown, balance: unknown]>;
export declare const addBalance: Method<"anvil_addBalance", Schema.Tuple<readonly [wireSchema, schema$1]>, Schema.Null, [address: unknown, amount: unknown]>;
export declare const dealERC20: Method<"anvil_dealERC20", Schema.Tuple<readonly [wireSchema, wireSchema, schema$1]>, Schema.Null, [address: unknown, token: unknown, balance: unknown]>;
export declare const setERC20Balance: Method<"anvil_setERC20Balance", Schema.Tuple<readonly [wireSchema, wireSchema, schema$1]>, Schema.Null, [address: unknown, token: unknown, balance: unknown]>;
export declare const setERC20Allowance: Method<"anvil_setERC20Allowance", Schema.Tuple<readonly [wireSchema, wireSchema, wireSchema, schema$1]>, Schema.Null, [owner: unknown, spender: unknown, token: unknown, amount: unknown]>;
export declare const setCode: Method<"anvil_setCode", Schema.Tuple<readonly [wireSchema, schema]>, Schema.Null, [address: unknown, code: unknown]>;
export declare const setNonce: Method<"anvil_setNonce", Schema.Tuple<readonly [wireSchema, numberSchema]>, Schema.Null, [address: unknown, nonce: unknown]>;
export declare const setStorageAt: Method<"anvil_setStorageAt", Schema.Tuple<readonly [wireSchema, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>]>, Schema.Boolean, [address: unknown, slot: unknown, value: unknown]>;

// named above: rpc/namespaces/anvil/time
export declare const getGenesisTime: Method<"anvil_getGenesisTime", Schema.Tuple<readonly []>, Schema.decodeTo<Schema.BigInt, Schema.Int, never, never>, readonly unknown[]>;
export declare const getLastBlockWallTime: Method<"anvil_getLastBlockWallTime", Schema.Tuple<readonly []>, Schema.Number, readonly unknown[]>;
export declare const increaseTime: Method<"anvil_increaseTime", Schema.Tuple<readonly [numberSchema]>, Schema.Number, [seconds: unknown]>;
export declare const setTime: Method<"anvil_setTime", Schema.Tuple<readonly [schema]>, Schema.Number, [timestamp: unknown]>;
export declare const setNextBlockTimestamp: Method<"anvil_setNextBlockTimestamp", Schema.Tuple<readonly [schema]>, Schema.Null, [timestamp: unknown]>;
export declare const setBlockTimestampInterval: Method<"anvil_setBlockTimestampInterval", Schema.Tuple<readonly [numberSchema]>, Schema.Null, [seconds: unknown]>;
export declare const removeBlockTimestampInterval: Method<"anvil_removeBlockTimestampInterval", Schema.Tuple<readonly []>, Schema.Boolean, readonly unknown[]>;

// named above: rpc/namespaces/eth/blocks
declare const blockByHash: Overloaded<readonly [Method<"eth_getBlockByHash", Schema.Tuple<readonly [schema$3, Schema.Literal<false>]>, Schema.NullOr<schema$1>, [blockHash: unknown, full: unknown]>, Method<"eth_getBlockByHash", Schema.Tuple<readonly [schema$3, Schema.Literal<true>]>, Schema.NullOr<fullSchema>, [blockHash: unknown, full: unknown]>, Method<"eth_getBlockByHash", Schema.Tuple<readonly [schema$3, Schema.Boolean]>, Schema.NullOr<Schema.Union<readonly [schema$1, fullSchema]>>, [blockHash: unknown, full: unknown]>], "method">;
export declare const getBlockByHash: {
  (blockHash: Hash, full?: false): Effect.Effect<Block | null, Error, Transport>;
  (blockHash: Hash, full: true): Effect.Effect<Full | null, Error, Transport>;
  (blockHash: Hash, full?: boolean): Effect.Effect<Any | null, Error, Transport>;
} & typeof blockByHash;
declare const blockByNumber: Overloaded<readonly [Method<"eth_getBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, Schema.Literal<false>]>, Schema.NullOr<schema$1>, [block: unknown, full: unknown]>, Method<"eth_getBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, Schema.Literal<true>]>, Schema.NullOr<fullSchema>, [block: unknown, full: unknown]>, Method<"eth_getBlockByNumber", Schema.Tuple<readonly [numberOrTagSchema, Schema.Boolean]>, Schema.NullOr<Schema.Union<readonly [schema$1, fullSchema]>>, [block: unknown, full: unknown]>], "method">;
export declare const getBlockByNumber: {
  (block: NumberOrTag, full?: false): Effect.Effect<Block | null, Error, Transport>;
  (block: NumberOrTag, full: true): Effect.Effect<Full | null, Error, Transport>;
  (block: NumberOrTag, full?: boolean): Effect.Effect<Any | null, Error, Transport>;
} & typeof blockByNumber;
export declare const getHeaderByHash: Method<"eth_getHeaderByHash", Schema.Tuple<readonly [schema$3]>, Schema.NullOr<Schema.Struct<{
  hash: Schema.NullOr<schema$3>;
  parentHash: schema$3;
  sha3Uncles: nullish<schema$3>;
  miner: Schema.NullOr<wireSchema>;
  stateRoot: schema$3;
  transactionsRoot: schema$3;
  receiptsRoot: schema$3;
  logsBloom: Schema.NullOr<schema>;
  difficulty: nullish<schema$4>;
  number: Schema.NullOr<schema$4>;
  gasLimit: schema$4;
  gasUsed: schema$4;
  timestamp: schema$4;
  extraData: schema;
  mixHash: nullish<schema$3>;
  nonce: nullish<schema>;
  totalDifficulty: nullish<schema$4>;
  baseFeePerGas: nullish<schema$4>;
  withdrawalsRoot: nullish<schema$3>;
  blobGasUsed: nullish<schema$4>;
  excessBlobGas: nullish<schema$4>;
  parentBeaconBlockRoot: nullish<schema$3>;
  requestsHash: nullish<schema$3>;
  blockAccessListHash: nullish<schema$3>;
  slotNumber: nullish<schema$4>;
  size: nullish<schema$4>;
}>>, [blockHash: unknown]>;
export declare const getHeaderByNumber: Method<"eth_getHeaderByNumber", Schema.Tuple<readonly [numberOrTagSchema]>, Schema.NullOr<Schema.Struct<{
  hash: Schema.NullOr<schema$3>;
  parentHash: schema$3;
  sha3Uncles: nullish<schema$3>;
  miner: Schema.NullOr<wireSchema>;
  stateRoot: schema$3;
  transactionsRoot: schema$3;
  receiptsRoot: schema$3;
  logsBloom: Schema.NullOr<schema>;
  difficulty: nullish<schema$4>;
  number: Schema.NullOr<schema$4>;
  gasLimit: schema$4;
  gasUsed: schema$4;
  timestamp: schema$4;
  extraData: schema;
  mixHash: nullish<schema$3>;
  nonce: nullish<schema>;
  totalDifficulty: nullish<schema$4>;
  baseFeePerGas: nullish<schema$4>;
  withdrawalsRoot: nullish<schema$3>;
  blobGasUsed: nullish<schema$4>;
  excessBlobGas: nullish<schema$4>;
  parentBeaconBlockRoot: nullish<schema$3>;
  requestsHash: nullish<schema$3>;
  blockAccessListHash: nullish<schema$3>;
  slotNumber: nullish<schema$4>;
  size: nullish<schema$4>;
}>>, [block: unknown]>;
export declare const getBlockTransactionCountByHash: Method<"eth_getBlockTransactionCountByHash", Schema.Tuple<readonly [schema$3]>, Schema.NullOr<numberSchema>, [blockHash: unknown]>;
export declare const getBlockTransactionCountByNumber: Method<"eth_getBlockTransactionCountByNumber", Schema.Tuple<readonly [numberOrTagSchema]>, Schema.NullOr<numberSchema>, [block: unknown]>;
export declare const getUncleCountByBlockHash: Method<"eth_getUncleCountByBlockHash", Schema.Tuple<readonly [schema$3]>, Schema.NullOr<numberSchema>, [blockHash: unknown]>;
export declare const getUncleCountByBlockNumber: Method<"eth_getUncleCountByBlockNumber", Schema.Tuple<readonly [numberOrTagSchema]>, Schema.NullOr<numberSchema>, [block: unknown]>;
export declare const getUncleByBlockHashAndIndex: Method<"eth_getUncleByBlockHashAndIndex", Schema.Tuple<readonly [schema$3, numberSchema]>, Schema.NullOr<schema$1>, [blockHash: unknown, index: unknown]>;
export declare const getUncleByBlockNumberAndIndex: Method<"eth_getUncleByBlockNumberAndIndex", Schema.Tuple<readonly [numberOrTagSchema, numberSchema]>, Schema.NullOr<schema$1>, [block: unknown, index: unknown]>;
export declare const getBlockReceipts: Method<"eth_getBlockReceipts", Schema.Tuple<readonly [schema$2]>, Schema.NullOr<Schema.$Array<schema$5>>, [block: unknown]>;
export declare const getBlockAccessList: Method<"eth_getBlockAccessList", Schema.Tuple<readonly [schema$2]>, Schema.NullOr<Schema.$Array<accountSchema>>, [block: unknown]>;

// named above: rpc/namespaces/eth/client
export declare const chainId: Method<"eth_chainId", Schema.Tuple<readonly []>, Schema.decodeTo<Schema.Number, Schema.String, never, never>, readonly unknown[]>;
export declare const blockNumber: Method<"eth_blockNumber", Schema.Tuple<readonly []>, schema$2, readonly unknown[]>;
export declare const syncing: Method<"eth_syncing", Schema.Tuple<readonly []>, schema$3, readonly unknown[]>;
export declare const coinbase: Method<"eth_coinbase", Schema.Tuple<readonly []>, wireSchema, readonly unknown[]>;
export declare const accounts: Method<"eth_accounts", Schema.Tuple<readonly []>, Schema.$Array<wireSchema>, readonly unknown[]>;
export declare const protocolVersion: Method<"eth_protocolVersion", Schema.Tuple<readonly []>, Schema.Union<readonly [Schema.Union<readonly [numberSchema, Schema.Number]>, Schema.decodeTo<Schema.Int, Schema.String, never, never>]>, readonly unknown[]>;
export declare const config: Method<"eth_config", Schema.Tuple<readonly []>, schema$1, readonly unknown[]>;
export declare const capabilities: Method<"eth_capabilities", Schema.Tuple<readonly []>, schema, readonly unknown[]>;

// named above: rpc/namespaces/eth/execution
export declare const call: Method<"eth_call", import("effect/Schema").Tuple<readonly [schema$8, optional<schema$3>, optional<schema$7>, optional<schema$4>]>, schema$5, [request: unknown, block?: unknown, stateOverride?: unknown, blockOverride?: unknown]>;
export declare const estimateGas: Method<"eth_estimateGas", import("effect/Schema").Tuple<readonly [schema$8, optional<schema$3>, optional<schema$7>, optional<schema$4>]>, schema$6, [request: unknown, block?: unknown, stateOverride?: unknown, blockOverride?: unknown]>;
export declare const createAccessList: Method<"eth_createAccessList", import("effect/Schema").Tuple<readonly [schema$8, optional<schema$3>]>, resultSchema, [request: unknown, block?: unknown]>;
export declare const simulateV1: Overloaded<readonly [Method<"eth_simulateV1", import("effect/Schema").Tuple<readonly [fullPayloadSchema, optional<schema$3>]>, import("effect/Schema").$Array<import("effect/Schema").Struct<{
  readonly hash: import("effect/Schema").NullOr<schema>;
  readonly parentHash: schema;
  readonly sha3Uncles: nullish<schema>;
  readonly miner: import("effect/Schema").NullOr<wireSchema>;
  readonly stateRoot: schema;
  readonly transactionsRoot: schema;
  readonly receiptsRoot: schema;
  readonly logsBloom: import("effect/Schema").NullOr<schema$5>;
  readonly difficulty: nullish<schema$6>;
  readonly number: import("effect/Schema").NullOr<schema$6>;
  readonly gasLimit: schema$6;
  readonly gasUsed: schema$6;
  readonly timestamp: schema$6;
  readonly extraData: schema$5;
  readonly mixHash: nullish<schema>;
  readonly nonce: nullish<schema$5>;
  readonly totalDifficulty: nullish<schema$6>;
  readonly baseFeePerGas: nullish<schema$6>;
  readonly withdrawalsRoot: nullish<schema>;
  readonly blobGasUsed: nullish<schema$6>;
  readonly excessBlobGas: nullish<schema$6>;
  readonly parentBeaconBlockRoot: nullish<schema>;
  readonly requestsHash: nullish<schema>;
  readonly blockAccessListHash: nullish<schema>;
  readonly slotNumber: nullish<schema$6>;
  readonly size: schema$6;
  readonly uncles: import("effect/Schema").decodeTo<import("effect/Schema").$Array<schema>, import("effect/Schema").optionalKey<import("effect/Schema").NullishOr<import("effect/Schema").$Array<import("effect/Schema").toEncoded<schema>>>>, never, never>;
  readonly withdrawals: nullish<import("effect/Schema").$Array<schema$1>>;
  readonly transactions: import("effect/Schema").$Array<schema$2>;
  readonly calls: import("effect/Schema").$Array<callSchema>;
}>>, [payload: unknown, block?: unknown]>, Method<"eth_simulateV1", import("effect/Schema").Tuple<readonly [payloadSchema, optional<schema$3>]>, import("effect/Schema").$Array<import("effect/Schema").Struct<{
  readonly hash: import("effect/Schema").NullOr<schema>;
  readonly parentHash: schema;
  readonly sha3Uncles: nullish<schema>;
  readonly miner: import("effect/Schema").NullOr<wireSchema>;
  readonly stateRoot: schema;
  readonly transactionsRoot: schema;
  readonly receiptsRoot: schema;
  readonly logsBloom: import("effect/Schema").NullOr<schema$5>;
  readonly difficulty: nullish<schema$6>;
  readonly number: import("effect/Schema").NullOr<schema$6>;
  readonly gasLimit: schema$6;
  readonly gasUsed: schema$6;
  readonly timestamp: schema$6;
  readonly extraData: schema$5;
  readonly mixHash: nullish<schema>;
  readonly nonce: nullish<schema$5>;
  readonly totalDifficulty: nullish<schema$6>;
  readonly baseFeePerGas: nullish<schema$6>;
  readonly withdrawalsRoot: nullish<schema>;
  readonly blobGasUsed: nullish<schema$6>;
  readonly excessBlobGas: nullish<schema$6>;
  readonly parentBeaconBlockRoot: nullish<schema>;
  readonly requestsHash: nullish<schema>;
  readonly blockAccessListHash: nullish<schema>;
  readonly slotNumber: nullish<schema$6>;
  readonly size: schema$6;
  readonly uncles: import("effect/Schema").decodeTo<import("effect/Schema").$Array<schema>, import("effect/Schema").optionalKey<import("effect/Schema").NullishOr<import("effect/Schema").$Array<import("effect/Schema").toEncoded<schema>>>>, never, never>;
  readonly withdrawals: nullish<import("effect/Schema").$Array<schema$1>>;
  readonly transactions: import("effect/Schema").$Array<schema>;
  readonly calls: import("effect/Schema").$Array<callSchema>;
}>>, [payload: unknown, block?: unknown]>], "method">;

// named above: rpc/namespaces/eth/fees
export declare const gasPrice: Method<"eth_gasPrice", Schema.Tuple<readonly []>, schema$1, readonly unknown[]>;
export declare const maxPriorityFeePerGas: Method<"eth_maxPriorityFeePerGas", Schema.Tuple<readonly []>, schema$1, readonly unknown[]>;
export declare const baseFee: Method<"eth_baseFee", Schema.Tuple<readonly []>, schema$1, readonly unknown[]>;
export declare const blobBaseFee: Method<"eth_blobBaseFee", Schema.Tuple<readonly []>, Schema.NullOr<schema$1>, readonly unknown[]>;
export declare const feeHistory: Method<"eth_feeHistory", Schema.Tuple<readonly [numberSchema, numberOrTagSchema, Schema.$Array<Schema.Number>]>, schema, [blockCount: unknown, newestBlock: unknown, rewardPercentiles: unknown]>;

// named above: rpc/namespaces/eth/filters
export declare const getLogs: Method<"eth_getLogs", Schema.Tuple<readonly [schema]>, Schema.$Array<schema$3>, [filter: unknown]>;
export declare const newFilter: Method<"eth_newFilter", Schema.Tuple<readonly [schema]>, schema$2, [filter: unknown]>;
export declare const newBlockFilter: Method<"eth_newBlockFilter", Schema.Tuple<readonly []>, schema$2, readonly unknown[]>;
export declare const newPendingTransactionFilter: Method<"eth_newPendingTransactionFilter", Schema.Tuple<readonly []>, schema$2, readonly unknown[]>;
export declare const uninstallFilter: Method<"eth_uninstallFilter", Schema.Tuple<readonly [schema$2]>, Schema.Boolean, [id: unknown]>;
export declare const getFilterChanges: Method<"eth_getFilterChanges", Schema.Tuple<readonly [schema$2]>, Schema.Union<readonly [Schema.$Array<schema$1>, Schema.$Array<schema$3>]>, [id: unknown]>;
export declare const getFilterLogs: Method<"eth_getFilterLogs", Schema.Tuple<readonly [schema$2]>, Schema.$Array<schema$3>, [id: unknown]>;

// named above: rpc/namespaces/eth/sending
export declare const sendTransaction: Method<"eth_sendTransaction", Schema.Tuple<readonly [schema$5]>, schema$2, [request: unknown]>;
export declare const sendTransactionSync: Method<"eth_sendTransactionSync", Schema.Tuple<readonly [schema$5]>, schema$4, [request: unknown]>;
export declare const sendRawTransaction: Method<"eth_sendRawTransaction", Schema.Tuple<readonly [schema$3]>, schema$2, [transaction: unknown]>;
export declare const sendRawTransactionSync: Method<"eth_sendRawTransactionSync", Schema.Tuple<readonly [schema$3, optional<Schema.Number>]>, schema$4, [transaction: unknown, timeout?: unknown]>;
export declare const fillTransaction: Method<"eth_fillTransaction", Schema.Tuple<readonly [schema$5]>, Schema.Struct<{
  readonly raw: schema$3;
  readonly tx: Schema.Union<readonly [Schema.Struct<{
    readonly to: Schema.NullOr<wireSchema>;
    readonly nonce: Schema.decodeTo<Schema.Number, schema, never, never>;
    readonly gas: schema;
    readonly value: schema;
    readonly input: schema$3;
    readonly type: Schema.withDecodingDefaultKey<Schema.Codec<"legacy", string, never, never>, never>;
    readonly gasPrice: schema;
    readonly chainId: nullish<numberSchema>;
  }>, Schema.Struct<{
    readonly to: Schema.NullOr<wireSchema>;
    readonly nonce: Schema.decodeTo<Schema.Number, schema, never, never>;
    readonly gas: schema;
    readonly value: schema;
    readonly input: schema$3;
    readonly chainId: numberSchema;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly type: Schema.Codec<"eip2930", string, never, never>;
    readonly gasPrice: schema;
  }>, Schema.Struct<{
    readonly to: Schema.NullOr<wireSchema>;
    readonly nonce: Schema.decodeTo<Schema.Number, schema, never, never>;
    readonly gas: schema;
    readonly value: schema;
    readonly input: schema$3;
    readonly chainId: numberSchema;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly maxFeePerGas: schema;
    readonly maxPriorityFeePerGas: schema;
    readonly gasPrice: nullish<schema>;
    readonly type: Schema.Codec<"eip1559", string, never, never>;
  }>, Schema.Struct<{
    readonly nonce: Schema.decodeTo<Schema.Number, schema, never, never>;
    readonly gas: schema;
    readonly value: schema;
    readonly input: schema$3;
    readonly chainId: numberSchema;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly maxFeePerGas: schema;
    readonly maxPriorityFeePerGas: schema;
    readonly gasPrice: nullish<schema>;
    readonly type: Schema.Codec<"eip4844", string, never, never>;
    readonly to: wireSchema;
    readonly maxFeePerBlobGas: schema;
    readonly blobVersionedHashes: Schema.$Array<schema$2>;
  }>, Schema.Struct<{
    readonly nonce: Schema.decodeTo<Schema.Number, schema, never, never>;
    readonly gas: schema;
    readonly value: schema;
    readonly input: schema$3;
    readonly chainId: numberSchema;
    readonly accessList: Schema.decodeTo<Schema.$Array<entrySchema>, Schema.optionalKey<Schema.NullishOr<Schema.$Array<Schema.toEncoded<entrySchema>>>>, never, never>;
    readonly maxFeePerGas: schema;
    readonly maxPriorityFeePerGas: schema;
    readonly gasPrice: nullish<schema>;
    readonly type: Schema.Codec<"eip7702", string, never, never>;
    readonly to: wireSchema;
    readonly authorizationList: Schema.$Array<schema$1>;
  }>]>;
}>, [request: unknown]>;
export declare const signTransaction: Method<"eth_signTransaction", Schema.Tuple<readonly [schema$5]>, Schema.decodeTo<schema$3, Schema.Union<readonly [schema$3, Schema.Struct<{
  readonly raw: schema$3;
}>]>, never, never>, [request: unknown]>;
export declare const sign: Method<"eth_sign", Schema.Tuple<readonly [wireSchema, schema$3]>, schema$3, [address: unknown, message: unknown]>;
export declare const signTypedDataV4: Method<"eth_signTypedData_v4", Schema.Tuple<readonly [wireSchema, Schema.String]>, schema$3, [address: unknown, typedData: unknown]>;

// named above: rpc/namespaces/eth/state
export declare const getBalance: Method<"eth_getBalance", Schema.Tuple<readonly [wireSchema, optional<schema$1>]>, schema$4, [address: unknown, block?: unknown]>;
export declare const getTransactionCount: Method<"eth_getTransactionCount", Schema.Tuple<readonly [wireSchema, optional<schema$1>]>, numberSchema, [address: unknown, block?: unknown]>;
export declare const getCode: Method<"eth_getCode", Schema.Tuple<readonly [wireSchema, optional<schema$1>]>, schema$2, [address: unknown, block?: unknown]>;
export declare const getStorageAt: Method<"eth_getStorageAt", Schema.Tuple<readonly [wireSchema, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>, optional<schema$1>]>, schema$2, [address: unknown, slot: unknown, block?: unknown]>;
export declare const getStorageValues: Method<"eth_getStorageValues", Schema.Tuple<readonly [Schema.Codec<{
  readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: readonly `0x${string}`[];
}, {
  readonly [x: string]: readonly string[];
}, never, never>, optional<schema$1>]>, Schema.Codec<{
  readonly [x: `0x${string}` & import("effect/Brand").Brand<"Address">]: readonly `0x${string}`[];
}, {
  readonly [x: string]: readonly string[];
}, never, never>, [slots: unknown, block?: unknown]>;
declare const askProof: Method<"eth_getProof", Schema.Tuple<readonly [wireSchema, Schema.$Array<Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.decodeTo<Schema.refine<`0x${string}`, Schema.String>, Schema.String, never, never>, never, never>>, optional<schema$1>]>, schema$3, [address: unknown, slots: unknown, block?: unknown]>;
export declare const getProof: typeof askProof;
export declare const getAccount: Method<"eth_getAccount", Schema.Tuple<readonly [wireSchema, schema$1]>, Schema.NullOr<schema>, [address: unknown, block: unknown]>;

// named above: rpc/namespaces/eth/transactions
export declare const getTransactionByHash: Method<"eth_getTransactionByHash", Schema.Tuple<readonly [schema]>, Schema.NullOr<schema$3>, [hash: unknown]>;
export declare const getTransactionByBlockHashAndIndex: Method<"eth_getTransactionByBlockHashAndIndex", Schema.Tuple<readonly [schema, numberSchema]>, Schema.NullOr<schema$3>, [blockHash: unknown, index: unknown]>;
export declare const getTransactionByBlockNumberAndIndex: Method<"eth_getTransactionByBlockNumberAndIndex", Schema.Tuple<readonly [numberOrTagSchema, numberSchema]>, Schema.NullOr<schema$3>, [block: unknown, index: unknown]>;
export declare const getTransactionBySenderAndNonce: Method<"eth_getTransactionBySenderAndNonce", Schema.Tuple<readonly [wireSchema, numberSchema]>, Schema.NullOr<schema$3>, [sender: unknown, nonce: unknown]>;
export declare const getTransactionReceipt: Method<"eth_getTransactionReceipt", Schema.Tuple<readonly [schema]>, Schema.NullOr<schema$2>, [hash: unknown]>;
export declare const getRawTransactionByHash: Method<"eth_getRawTransactionByHash", Schema.Tuple<readonly [schema]>, Schema.NullOr<schema$1>, [hash: unknown]>;
export declare const getRawTransactionByBlockHashAndIndex: Method<"eth_getRawTransactionByBlockHashAndIndex", Schema.Tuple<readonly [schema, numberSchema]>, Schema.NullOr<schema$1>, [blockHash: unknown, index: unknown]>;
export declare const getRawTransactionByBlockNumberAndIndex: Method<"eth_getRawTransactionByBlockNumberAndIndex", Schema.Tuple<readonly [numberOrTagSchema, numberSchema]>, Schema.NullOr<schema$1>, [block: unknown, index: unknown]>;
export declare const pendingTransactions: Method<"eth_pendingTransactions", Schema.Tuple<readonly []>, Schema.$Array<schema$3>, readonly unknown[]>;

// named above: rpc/shapes/chain/block/errors
declare const BlockInvalid_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "BlockInvalid";
} & Readonly<A>;
export declare class BlockInvalid extends BlockInvalid_base<{
  readonly reason: {
    readonly _tag: "OtherHash";
    readonly hash: Hash;
  } | {
    readonly _tag: "Missing";
    readonly field: string;
  } | {
    readonly _tag: "Malformed";
    readonly field: string;
  };
  readonly message: string;
}> {}

// named above: rpc/shapes/chain/block/verify
export interface Verified {
  readonly hash: Hash;
  readonly parentHash: Hash;
  readonly sha3Uncles: Hash;
  readonly miner: Address;
  readonly stateRoot: Hash;
  readonly transactionsRoot: Hash;
  readonly receiptsRoot: Hash;
  readonly logsBloom: Hex;
  readonly difficulty: bigint;
  readonly number: bigint;
  readonly gasLimit: bigint;
  readonly gasUsed: bigint;
  readonly timestamp: bigint;
  readonly extraData: Hex;
  readonly mixHash: Hash;
  readonly nonce: Hex;
  readonly baseFeePerGas?: bigint;
  readonly withdrawalsRoot?: Hash;
  readonly blobGasUsed?: bigint;
  readonly excessBlobGas?: bigint;
  readonly parentBeaconBlockRoot?: Hash;
  readonly requestsHash?: Hash;
  readonly blockAccessListHash?: Hash;
  readonly slotNumber?: bigint;
}
export declare const verify: (header: Header, trusted: Hash) => Effect.Effect<Verified, BlockInvalid>;

// named above: rpc/shapes/chain/proof/errors
declare const ProofInvalid_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "ProofInvalid";
} & Readonly<A>;
export declare class ProofInvalid extends ProofInvalid_base<{
  readonly part: "account" | "storage";
  readonly key?: Hex;
  readonly message: string;
}> {}

// named above: rpc/shapes/chain/proof/verify
export declare const verify: (proof: Proof, stateRoot: Hash) => Effect.Effect<Proof, ProofInvalid>;

// named above: safe/app/service
export type Around = {
  readonly _tag: "Asking" | "Safe" | "Outside";
};
declare const SafeApp_base: Context.ServiceClass<SafeApp, "@ethect/core/SafeApp", {
  readonly request: (method: string, params?: unknown, options?: {
    readonly timeout?: Duration.Input;
  }) => Effect.Effect<unknown, SafeAppError>;
  readonly around: Effect.Effect<Around>;
  readonly changes: Stream.Stream<Around>;
}>;
export declare class SafeApp extends SafeApp_base {}

// named above: safe/app/wallets
export declare const id = "safe";
export declare const wallets: Layer.Layer<Wallets, never, SafeApp>;

// named above: safe/contract
export declare const Contract: At<{
  readonly VERSION: Fn<"VERSION", readonly [], string, never, "view", never>;
  readonly nonce: Fn<"nonce", readonly [], bigint, never, "view", never>;
  readonly getThreshold: Fn<"getThreshold", readonly [], bigint, never, "view", never>;
  readonly getOwners: Fn<"getOwners", readonly [], readonly Address[], never, "view", never>;
  readonly isOwner: Fn<"isOwner", [owner: Address], boolean, never, "view", never>;
  readonly getModulesPaginated: Fn<"getModulesPaginated", [start: Address, pageSize: bigint], {
    readonly array: readonly Address[];
    readonly next: Address;
  }, never, "view", never>;
  readonly isModuleEnabled: Fn<"isModuleEnabled", [module: Address], boolean, never, "view", never>;
  readonly getStorageAt: Fn<"getStorageAt", [slot: bigint, words: bigint], `0x${string}`, never, "view", never>;
  readonly domainSeparator: Fn<"domainSeparator", readonly [], `0x${string}`, never, "view", never>;
  readonly approvedHashes: Fn<"approvedHashes", [owner: Address, safeTxHash: `0x${string}`], bigint, never, "view", never>;
  readonly getTransactionHash: Fn<"getTransactionHash", [to: Address, value: bigint, data: `0x${string}`, operation: number, safeTxGas: bigint, baseGas: bigint, gasPrice: bigint, gasToken: Address, refundReceiver: Address, nonce: bigint], `0x${string}`, never, "view", never>;
  readonly approveHash: Fn<"approveHash", [safeTxHash: `0x${string}`], void, never, "nonpayable", never>;
  readonly execTransaction: Fn<"execTransaction", [to: Address, value: bigint, data: `0x${string}`, operation: number, safeTxGas: bigint, baseGas: bigint, gasPrice: bigint, gasToken: Address, refundReceiver: Address, signatures: `0x${string}`], boolean, never, "payable", never>;
  readonly addOwnerWithThreshold: Fn<"addOwnerWithThreshold", [owner: Address, threshold: bigint], void, never, "nonpayable", never>;
  readonly removeOwner: Fn<"removeOwner", [previous: Address, owner: Address, threshold: bigint], void, never, "nonpayable", never>;
  readonly swapOwner: Fn<"swapOwner", [previous: Address, owner: Address, by: Address], void, never, "nonpayable", never>;
  readonly changeThreshold: Fn<"changeThreshold", [threshold: bigint], void, never, "nonpayable", never>;
  readonly enableModule: Fn<"enableModule", [module: Address], void, never, "nonpayable", never>;
  readonly disableModule: Fn<"disableModule", [previous: Address, module: Address], void, never, "nonpayable", never>;
  readonly setGuard: Fn<"setGuard", [guard: Address], void, never, "nonpayable", never>;
  readonly setModuleGuard: Fn<"setModuleGuard", [guard: Address], void, never, "nonpayable", never>;
  readonly setFallbackHandler: Fn<"setFallbackHandler", [handler: Address], void, never, "nonpayable", never>;
  readonly execTransactionFromModule: Fn<"execTransactionFromModule", [to: Address, value: bigint, data: `0x${string}`, operation: number], boolean, never, "nonpayable", never>;
  readonly setup: Fn<"setup", [owners: readonly Address[], threshold: bigint, to: Address, data: `0x${string}`, fallbackHandler: Address, paymentToken: Address, payment: bigint, paymentReceiver: Address], void, never, "nonpayable", never>;
  readonly SafeSetup: (new (value: {
    readonly initiator: Address;
    readonly owners: readonly Address[];
    readonly threshold: bigint;
    readonly initializer: Address;
    readonly fallbackHandler: Address;
  } & Emitted) => {
    readonly initiator: Address;
    readonly owners: readonly Address[];
    readonly threshold: bigint;
    readonly initializer: Address;
    readonly fallbackHandler: Address;
  } & Emitted & {
    readonly _tag: "SafeSetup";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly initiator: Indexed<Address, never>;
    };
  };
  readonly ExecutionSuccess: (new (value: {
    readonly txHash: `0x${string}`;
    readonly payment: bigint;
  } & Emitted) => {
    readonly txHash: `0x${string}`;
    readonly payment: bigint;
  } & Emitted & {
    readonly _tag: "ExecutionSuccess";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly txHash: Indexed<`0x${string}`, never>;
    };
  };
  readonly ExecutionFailure: (new (value: {
    readonly txHash: `0x${string}`;
    readonly payment: bigint;
  } & Emitted) => {
    readonly txHash: `0x${string}`;
    readonly payment: bigint;
  } & Emitted & {
    readonly _tag: "ExecutionFailure";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly txHash: Indexed<`0x${string}`, never>;
    };
  };
  readonly ApproveHash: (new (value: {
    readonly approvedHash: `0x${string}`;
    readonly owner: Address;
  } & Emitted) => {
    readonly approvedHash: `0x${string}`;
    readonly owner: Address;
  } & Emitted & {
    readonly _tag: "ApproveHash";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly approvedHash: Indexed<`0x${string}`, never>;
      readonly owner: Indexed<Address, never>;
    };
  };
  readonly SignMsg: (new (value: {
    readonly msgHash: `0x${string}`;
  } & Emitted) => {
    readonly msgHash: `0x${string}`;
  } & Emitted & {
    readonly _tag: "SignMsg";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly msgHash: Indexed<`0x${string}`, never>;
    };
  };
  readonly AddedOwner: (new (value: {
    readonly owner: Address;
  } & Emitted) => {
    readonly owner: Address;
  } & Emitted & {
    readonly _tag: "AddedOwner";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
    };
  };
  readonly RemovedOwner: (new (value: {
    readonly owner: Address;
  } & Emitted) => {
    readonly owner: Address;
  } & Emitted & {
    readonly _tag: "RemovedOwner";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly owner: Indexed<Address, never>;
    };
  };
  readonly ChangedThreshold: (new (value: {
    readonly threshold: bigint;
  } & Emitted) => {
    readonly threshold: bigint;
  } & Emitted & {
    readonly _tag: "ChangedThreshold";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {};
  };
  readonly EnabledModule: (new (value: {
    readonly module: Address;
  } & Emitted) => {
    readonly module: Address;
  } & Emitted & {
    readonly _tag: "EnabledModule";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly module: Indexed<Address, never>;
    };
  };
  readonly DisabledModule: (new (value: {
    readonly module: Address;
  } & Emitted) => {
    readonly module: Address;
  } & Emitted & {
    readonly _tag: "DisabledModule";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly module: Indexed<Address, never>;
    };
  };
  readonly ChangedGuard: (new (value: {
    readonly guard: Address;
  } & Emitted) => {
    readonly guard: Address;
  } & Emitted & {
    readonly _tag: "ChangedGuard";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly guard: Indexed<Address, never>;
    };
  };
  readonly ChangedFallbackHandler: (new (value: {
    readonly handler: Address;
  } & Emitted) => {
    readonly handler: Address;
  } & Emitted & {
    readonly _tag: "ChangedFallbackHandler";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly handler: Indexed<Address, never>;
    };
  };
  readonly ExecutionFromModuleSuccess: (new (value: {
    readonly module: Address;
  } & Emitted) => {
    readonly module: Address;
  } & Emitted & {
    readonly _tag: "ExecutionFromModuleSuccess";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly module: Indexed<Address, never>;
    };
  };
  readonly ExecutionFromModuleFailure: (new (value: {
    readonly module: Address;
  } & Emitted) => {
    readonly module: Address;
  } & Emitted & {
    readonly _tag: "ExecutionFromModuleFailure";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly module: Indexed<Address, never>;
    };
  };
  readonly SafeReceived: (new (value: {
    readonly sender: Address;
    readonly value: bigint;
  } & Emitted) => {
    readonly sender: Address;
    readonly value: bigint;
  } & Emitted & {
    readonly _tag: "SafeReceived";
  }) & {
    readonly signature: string;
    readonly topic: `0x${string}`;
    readonly indexed: {
      readonly sender: Indexed<Address, never>;
    };
  };
}>;

// named above: safe/queue/service
declare const SafeQueue_base: Context.ServiceClass<SafeQueue, "@ethect/core/SafeQueue", {
  readonly put: (entry: Entry) => Effect.Effect<Queued, SafeQueueError>;
  readonly get: (of: {
    readonly safe: Address;
    readonly chainId: number;
    readonly safeTxHash: Hash;
  }) => Effect.Effect<Entry, SafeQueueError>;
  readonly waiting: (of: {
    readonly safe: Address;
    readonly chainId: number;
  }) => Effect.Effect<ReadonlyArray<Entry>, SafeQueueError>;
}>;
export declare class SafeQueue extends SafeQueue_base {}

// named above: signer/Estimate
declare const EstimateReverted_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "EstimateReverted";
} & Readonly<A>;
declare class EstimateReverted extends EstimateReverted_base<{
  readonly call?: number;
  readonly data: Hex | undefined;
  readonly cause?: RpcError;
}> {
  get message(): string;
}
export { EstimateReverted as Reverted };

// named above: signer/connected
export declare const connected: (options?: WalletOptions) => Layer.Layer<Signer | Sender, never, Connection>;

// named above: signer/domainOf
declare const DomainError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TypedDataDomainError";
} & Readonly<A>;
export declare class DomainError extends DomainError_base<{
  readonly reason: {
    readonly _tag: "OtherContract";
    readonly domain: Domain;
  } | {
    readonly _tag: "OtherChain";
    readonly domain: Domain;
  } | {
    readonly _tag: "UnknownFields";
    readonly extensions: ReadonlyArray<bigint>;
  };
  readonly message: string;
}> {}
export declare const domainOf: (contract: Address) => Effect.Effect<Domain, DomainError | Error, Reader | Transport>;

// named above: signer/errors
declare const SignerError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => Cause.YieldableError & {
  readonly _tag: "SignerError";
} & Readonly<A>;
export declare class SignerError extends SignerError_base<{
  readonly reason: {
    readonly _tag: "Unauthorized";
  } | {
    readonly _tag: "ChainMismatch";
  } | {
    readonly _tag: "UnknownChain";
  } | {
    readonly _tag: "Disconnected";
  } | {
    readonly _tag: "InvalidKey";
  } | {
    readonly _tag: "MissingKey";
    readonly variable: string;
  } | {
    readonly _tag: "UnknownBatch";
  } | {
    readonly _tag: "Unknown";
  } | {
    readonly _tag: "MissingNonce";
    readonly nonce: number;
  } | {
    readonly _tag: "InsufficientFunds";
  } | {
    readonly _tag: "FeeTooLow";
  } | {
    readonly _tag: "GasPriceTooHigh";
    readonly gasPrice: bigint;
    readonly maxGasPrice: bigint;
  } | {
    readonly _tag: "FeeTooHigh";
    readonly fee: bigint;
    readonly maxFee: bigint;
  } | {
    readonly _tag: "GasTooLow";
  } | {
    readonly _tag: "AlreadyKnown";
  } | {
    readonly _tag: "ReplacementUnderpriced";
  } | {
    readonly _tag: "RequestPending";
  } | {
    readonly _tag: "Unsupported";
  } | {
    readonly _tag: "TimedOut";
  };
  readonly message: string;
  readonly cause?: RpcError | CodecError | SafeQueueError | Cause.UnknownError;
}> {}
declare const SignerRejected_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => Cause.YieldableError & {
  readonly _tag: "SignerRejected";
} & Readonly<A>;
export declare class SignerRejected extends SignerRejected_base<{
  readonly chainId?: number;
  readonly message: string;
}> {}

// named above: signer/local/account
export declare const make: {
  (account: AuthorizingAccount, options?: LocalOptions): Layer.Layer<Signer | Sender | Authorizer>;
  (account: Account, options?: LocalOptions): Layer.Layer<Signer | Sender>;
};
export type { Account, AuthorizingAccount, Unsigned };

// named above: signer/local/all
export declare const all: <const L extends ReadonlyArray<Layer.Layer<Signer | Sender, any, any>>>(signers: L) => Layer.Layer<Signer | Sender | Extract<Layer.Success<L[number]>, Authorizer | Digests>, Layer.Error<L[number]>, Layer.Services<L[number]>>;

// named above: signer/local/capabilities
export declare const capabilities: {
  (options: {
    readonly chainId: number;
    readonly from?: Address;
  }): Effect.Effect<Capabilities, SignerError, Sender>;
  (options?: {
    readonly from?: Address;
  }): Effect.Effect<Capabilities, SignerError, Sender | Transport>;
};

// named above: signer/local/fromSign
export declare const fromSign: (signer: DigestAccount, options?: LocalOptions) => Layer.Layer<Signer | Sender | Authorizer | Digests>;

// named above: signer/local/generatePrivateKey
export declare const generatePrivateKey: Effect.Effect<Redacted.Redacted<string>>;

// named above: signer/local/nonces
export type Nonces = Nonces$1;
export declare const Nonces: {
  readonly serial: BuiltInNonces;
  readonly pipelined: (options: {
    readonly inFlight: number;
    readonly gap: "fill" | "leave";
  }) => BuiltInNonces;
  readonly reset: (account: Address) => Effect.Effect<void, Error, Transport>;
};

// named above: signer/local/privateKey
export declare const privateKey: (key: Redacted.Redacted<string>, options?: LocalOptions) => Layer.Layer<Signer | Sender | Authorizer | Digests, SignerError>;
export declare const privateKeyConfig: (config: Config.Config<Redacted.Redacted<string>>, options?: LocalOptions) => Layer.Layer<Signer | Sender | Authorizer | Digests, SignerError>;

// named above: signer/local/sender
export declare const address: Effect.Effect<Address, SignerError, Signer>;

// named above: signer/local/signing
export declare const signMessage: (message: string | {
  readonly raw: Hex;
}, options?: {
  readonly from?: Address;
  readonly timeout?: Duration.Input;
}) => Effect.Effect<Hex, SignerRejected | SignerError, Signer>;
export declare const signTypedData: (data: TypedData, options?: {
  readonly from?: Address;
  readonly timeout?: Duration.Input;
}) => Effect.Effect<Hex, SignerRejected | SignerError, Signer>;
export declare const signTransaction: <const C extends Sendable>(call: C, options?: {
  readonly from?: Address;
  readonly fields?: Fields;
  readonly deployedLater?: boolean;
}) => Effect.Effect<Signed, SignerRejected | TxUnsupported | TxNoContract | Reverted<C extends {
  readonly data: Data<any, infer E, any, any>;
} ? E : never> | (C extends {
  readonly data: Data<any, any, any, infer F>;
} ? F : never) | AbiError | SignerError | Error, Sender | Transport>;
export declare const signAuthorization: (delegate: Address, options?: {
  readonly from?: Address;
  readonly nonce?: number;
  readonly everyChain?: boolean;
  readonly deployedLater?: boolean;
}) => Effect.Effect<Authorization, SignerRejected | SignerError | TxNoContract | Error, Authorizer | Transport>;

// named above: signer/service
declare const Signer_base: Context.ServiceClass<Signer, "@ethect/core/Signer", {
  readonly accounts: Effect.Effect<ReadonlyArray<Address>, SignerError>;
  readonly signMessage: (account: Address, message: Hex) => Effect.Effect<Hex, SignerRejected | SignerError>;
  readonly signTypedData: (account: Address, data: TypedData) => Effect.Effect<Hex, SignerRejected | SignerError>;
}>;
export declare class Signer extends Signer_base {}
declare const Sender_base: Context.ServiceClass<Sender, "@ethect/core/Signer/Sender", {
  readonly accounts: Effect.Effect<ReadonlyArray<Address>, SignerError>;
  readonly capabilities: (account: Address, chainId: number) => Effect.Effect<Capabilities, SignerError>;
  readonly signsHere?: (account: Address) => Effect.Effect<boolean, SignerError>;
  readonly capsFees?: (account: Address) => Effect.Effect<boolean, SignerError>;
  readonly delegates?: (account: Address) => Effect.Effect<boolean, SignerError>;
  readonly submit: (request: {
    readonly calls: ReadonlyArray<Encoded>;
    readonly atomic: boolean;
    readonly from: Address;
    readonly chainId: number;
    readonly id?: string;
    readonly capabilities?: Request;
    readonly fields?: Fields | ReadonlyArray<Fields>;
    readonly maxGasPrice?: bigint;
    readonly maxFee?: bigint;
    readonly delegate?: {
      readonly address: Address;
      readonly authorize: (nonce: number) => Effect.Effect<Authorization, SignerRejected | SignerError>;
    };
    readonly onSigned?: (signed: Signed, call: number) => Effect.Effect<void, SignerError>;
  }) => Effect.Effect<Pending, SignerRejected | TxUnsupported | TxPartial | TxLost | EstimateReverted | SignerError | Error, Transport>;
  readonly replace: (request: {
    readonly call: Encoded;
    readonly from: Address;
    readonly chainId: number;
    readonly fields: Fields & {
      readonly nonce: number;
      readonly gas: bigint;
    };
    readonly replaces: ReadonlyArray<Hash>;
    readonly onSigned?: (signed: Signed) => Effect.Effect<void, SignerError>;
  }) => Effect.Effect<Hash | undefined, SignerRejected | TxUnsupported | SignerError | Error, Transport>;
  readonly status: (handle: Handle) => Effect.Effect<Handle.Status, SignerError, Transport>;
  readonly signTransaction: (account: Address, call: Encoded, fields: Fields,
  maxima?: Maxima) => Effect.Effect<Signed, SignerRejected | TxUnsupported | SignerError | Error, Transport>;
}>;
export declare class Sender extends Sender_base {}
declare const Authorizer_base: Context.ServiceClass<Authorizer, "@ethect/core/Signer/Authorizer", {
  readonly accounts: Effect.Effect<ReadonlyArray<Address>, SignerError>;
  readonly signAuthorization: (account: Address, authorization: UnsignedAuthorization) => Effect.Effect<Authorization, SignerRejected | SignerError>;
}>;
export declare class Authorizer extends Authorizer_base {}
declare const Digests_base: Context.ServiceClass<Digests, "@ethect/core/Signer/Digests", {
  readonly accounts: Effect.Effect<ReadonlyArray<Address>, SignerError>;
  readonly signDigest: (account: Address, digest: Hash) => Effect.Effect<Hex, SignerRejected | SignerError>;
}>;
export declare class Digests extends Digests_base {}
export type { Capabilities, Signed, TypedData, UnsignedAuthorization };

// named above: signer/wallet/wallet
export declare const wallet: (provider: Provider, options?: {
  readonly onWrongChain?: "switch" | "fail";
  readonly capabilitiesTimeout?: Duration.Input;
}) => Layer.Layer<Signer | Sender>;

// named above: siwe/connect
export declare const connect: (wallet: Wallet, fields: Omit<Fields, "address">) => Effect.Effect<Signed, Failure, Connection>;

// named above: siwe/errors
declare const SiweMalformed_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SiweMalformed";
} & Readonly<A>;
export declare class SiweMalformed extends SiweMalformed_base<{
  readonly field: keyof Fields | "version" | "message" | "signature" | "timeout";
  readonly message: string;
}> {}
declare const SiweRefused_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SiweRefused";
} & Readonly<A>;
export declare class SiweRefused extends SiweRefused_base<{
  readonly reason: {
    readonly _tag: "Domain";
  } | {
    readonly _tag: "Scheme";
  } | {
    readonly _tag: "Uri";
  } | {
    readonly _tag: "Address";
  } | {
    readonly _tag: "Chain";
  } | {
    readonly _tag: "Statement";
  } | {
    readonly _tag: "Expired";
  } | {
    readonly _tag: "NotYetValid";
  } | {
    readonly _tag: "Signature";
  } | {
    readonly _tag: "Nonce";
  };
  readonly message: string;
}> {}
declare const SiweNoncesError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "SiweNoncesError";
} & Readonly<A>;
export declare class SiweNoncesError extends SiweNoncesError_base<{
  readonly message: string;
  readonly cause: unknown;
}> {}
declare const RecapError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "RecapError";
} & Readonly<A>;
export declare class RecapError extends RecapError_base<{
  readonly message: string;
}> {}

// named above: siwe/message
export declare const parseResult: (text: string) => Result.Result<Message, SiweMalformed>;
export declare const parse: (text: string) => Effect.Effect<Message, SiweMalformed>;
export declare const make: (fields: Fields) => Effect.Effect<Message, SiweMalformed>;

// named above: siwe/nonces
declare const Nonces_base: Context.ServiceClass<Nonces, "@ethect/core/Siwe/Nonces", {
  readonly keep: (nonce: string) => Effect.Effect<void, SiweNoncesError>;
  readonly take: (nonce: string) => Effect.Effect<boolean, SiweNoncesError>;
}>;
export declare class Nonces extends Nonces_base {
  static readonly memory: (options?: {
    readonly timeToLive?: Duration.Input;
  }) => Layer.Layer<Nonces>;
}
export declare const nonce: Effect.Effect<string, SiweNoncesError, Nonces>;

// named above: siwe/signIn
export declare const signIn: (fields: Omit<Fields, "address"> & {
  readonly address?: Address;
}, options?: {
  readonly timeout?: Duration.Input | undefined;
}) => Effect.Effect<Signed, Failure, Signer>;

// named above: siwe/signed
export type Signed = {
  readonly message: string;
  readonly signature: Hex;
};
export declare const Signed: Schema.Codec<Signed, {
  readonly message: string;
  readonly signature: string;
}>;

// named above: siwe/verify
export declare const verify: (signed: Signed, expected: Expected) => Effect.Effect<Message, SiweMalformed | SiweRefused | SiweNoncesError | Error, Nonces | Transport>;

// named above: testing/announce
export declare const announce: (wallet: TestWallet, { id, name, icon }?: Announcement) => Effect.Effect<void, never, Scope.Scope>;

// named above: testing/anvilError
declare const AnvilError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "AnvilError";
} & Readonly<A>;
export declare class AnvilError extends AnvilError_base<{
  readonly message: string;
  readonly output: string;
  readonly cause?: unknown;
}> {}

// named above: testing/delegate
export declare const placeDelegate: (delegate: Simple7702) => Effect.Effect<void, Error, Transport>;

// named above: testing/mock/handlers
export type Failure = typeof Wire.Type;
export interface Handler {
  readonly method: string;
  readonly respond: (params: unknown) => Effect.Effect<unknown, unknown>;
  readonly accepts?: (params: unknown) => boolean;
}
type Mockable = Any | {
  readonly method: string;
  readonly variants: ReadonlyArray<Any>;
};
type Variant<M extends Mockable> = M extends {
  readonly variants: ReadonlyArray<infer V>;
} ? V : M;
export declare const handler: <M extends Mockable>(method: M, respond: (...args: Parameters<Variant<M>>) => Effect.Effect<Variant<M>["result"]["Type"], Failure>) => Handler;

// named above: testing/mock/node
export interface Outcome {
  readonly status?: Status;
  readonly logs?: ReadonlyArray<{
    readonly address: Address;
    readonly topics: ReadonlyArray<Hex>;
    readonly data: Hex;
  }>;
  readonly gasUsed?: bigint;
}
export interface NodeOptions {
  readonly chainId?: number;
  readonly balances?: Readonly<Record<Address, bigint>>;
  readonly outcome?: (transaction: Transaction) => Effect.Effect<Outcome>;
}
export declare const node: ({ chainId, balances, outcome }?: NodeOptions) => ReadonlyArray<Handler>;

// named above: testing/mock/reads
export interface ReadOptions {
  readonly at: Address | "any";
}
export declare const read: <Args extends ReadonlyArray<unknown>, A, E, F>(fn: Fn<string, Args, A, E, Mutability, F>, respond: (...args: Args) => Effect.Effect<NoInfer<A>, NoInfer<E> | Failure>, { at }: ReadOptions) => Handler;

// named above: testing/multicall3
export declare const placeMulticall3: (at?: Address) => Effect.Effect<void, Error, Transport>;

// named above: testing/profiles
export declare const profiles: {
  readonly ambire: Profile;
  readonly metamask: Profile;
  readonly rainbow: Profile;
  readonly rabby: Profile;
  readonly safe: Profile;
};

// named above: testing/reorg
export declare const reorg: (depth: number) => Effect.Effect<void, Error, Transport>;

// named above: testing/safe/page
declare const TestSafeError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TestSafeError";
} & Readonly<A>;
export declare class TestSafeError extends TestSafeError_base<{
  readonly message: string;
}> {}
export interface Options {
  readonly address?: Address;
  readonly owners?: ReadonlyArray<Address>;
  readonly threshold?: number;
  readonly readOnly?: boolean;
  readonly signsOnChain?: boolean;
  readonly tokens?: ReadonlyArray<Address>;
  readonly app?: Origin;
}
export interface Signing {
  readonly id: Hash;
  readonly message: string | TypedData;
  readonly confirmedBy: ReadonlyArray<Address>;
}

// named above: testing/safeContracts
export interface PlaceSafeOptions {
  readonly version?: "1.4.1" | "1.5.0";
}
export declare const placeSafe: (read: (contract: string) => string, options?: PlaceSafeOptions) => Effect.Effect<void, AnvilError | Error, Transport>;

// named above: transport/chains
declare const Chains_base: Context.ServiceClass<Chains, "@ethect/core/Transport/Chains", {
  readonly all: ReadonlyArray<Chain>;
  readonly get: (chainId: number) => Effect.Effect<Context.Context<Transport>, TransportUnknownChain>;
}>;
export declare class Chains extends Chains_base {}
export declare const bare: <const Entry extends Connected<any, any>>(chain: Entry) => Layer.Layer<Provides<Entry>, TransportUnknownChain, Needs<Entry>>;
export declare const layer: <const Entry extends Connected<any, any>>(chain: Entry) => Layer.Layer<Provides<Entry> | Chains | Reader, TransportUnknownChain, Needs<Entry>>;
export declare const chains: <const Entries extends ReadonlyArray<Connected<any, any>>>(entries: Entries) => Layer.Layer<Chains | Reader, never, Needs<Entries[number]>>;
export declare const bareChains: <const Entries extends ReadonlyArray<Connected<any, any>>>(entries: Entries) => Layer.Layer<Chains, never, Needs<Entries[number]>>;
export declare const fromChains: (chain: Chain | number) => Layer.Layer<Transport, TransportUnknownChain, Chains>;
export declare const on: (chain: Chain | number) => <Self extends Effect.Effect<any, any, any> | Stream.Stream<any, any, any>>(self: Self) => On<Self>;
export { type Needs, type On, type Provides, TransportUnknownChain };

// named above: transport/config
export declare const httpConfig: (config: Config.Config<Url | URL>, options?: HttpOptions) => Connector<HttpClient.HttpClient>;
export declare const webSocketConfig: (config: Config.Config<Url | URL>, options?: SocketOptions) => Connector<Socket.WebSocketConstructor, Transport | Subscriptions>;

// named above: transport/connector
export declare const fromLayer: {
  <R>(transport: Layer.Layer<Transport | Subscriptions, never, R>): Connector<R, Transport | Subscriptions>;
  <R>(transport: Layer.Layer<Transport, never, R>): Connector<R>;
};
export type { Connected, Connector };

// named above: transport/deadline
export declare const Deadline: Context.Reference<number | undefined>;

// named above: transport/failures
export declare const isTransient: (failure: {
  readonly _tag: string;
}) => boolean;

// named above: transport/fallback
export declare const fallback: <const Members extends ReadonlyArray<Connector<any, any>>>(members: Members, options?: Retrying) => Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>>;

// named above: transport/http
export declare const http: {
  (): Connector<HttpClient.HttpClient>;
  (url: Url | URL, options?: HttpOptions): Connector<HttpClient.HttpClient>;
};

// named above: transport/ipc
export declare const ipc: (options?: SocketOptions) => Connector<Socket.Socket, Transport | Subscriptions>;

// named above: transport/measured
export declare const measured: Wrap;

// named above: transport/measuredSubscriptions
export declare const measuredSubscriptions: Wrap;

// named above: transport/metrics
export declare const requests: Metric.Counter<number>;
export declare const duration: Metric.Histogram<Duration.Duration>;
export declare const failures: Metric.Counter<number>;
export declare const subscriptions: Metric.Counter<number>;
export declare const pushed: Metric.Counter<number>;
export declare const metrics: {
  readonly requests: Metric.Counter<number>;
  readonly duration: Metric.Histogram<Duration.Duration>;
  readonly failures: Metric.Counter<number>;
  readonly subscriptions: Metric.Counter<number>;
  readonly pushed: Metric.Counter<number>;
};

// named above: transport/nodeFailure
export declare const isNodeFailure: (error: Error) => boolean;

// named above: transport/provider
export declare const eip1193: (provider: Provider) => Connector<never, Transport | Subscriptions>;

// named above: transport/retries
export interface Retries {
  readonly while?: (error: Error) => boolean;
  readonly when?: "It is `while`, as `Effect.retry` has it";
  readonly schedule?: Schedule.Schedule<unknown, Error>;
}
export declare const Retries: Context.Reference<Retries>;

// named above: transport/routed
export declare const routed: <const Members extends ReadonlyArray<Connector<any, any>>>(members: Members, route: (request: Request, members: { readonly [K in keyof Members]: Member; }) => Effect.Effect<unknown, Error>) => Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>>;

// named above: transport/service
declare const Transport_base: Context.ServiceClass<Transport, "@ethect/core/Transport", {
  readonly request: (method: string, params: Params) => Effect.Effect<unknown, Error>;
}>;
export declare class Transport extends Transport_base {}
declare const Subscriptions_base: Context.ServiceClass<Subscriptions, "@ethect/core/Subscriptions", {
  readonly opened: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>;
}>;
export declare class Subscriptions extends Subscriptions_base {}
export type { Error, Opened };

// named above: transport/subscriptions
export declare const make: ({ items, ...connection }: PushConnection) => Subscriptions["Service"];

// named above: transport/timeout
export declare const Timeout: Context.Reference<Duration.Input>;

// named above: transport/unknownChain
declare const TransportUnknownChain_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TransportUnknownChain";
} & Readonly<A>;
export declare class TransportUnknownChain extends TransportUnknownChain_base<{
  readonly chainId: number;
  readonly message: string;
}> {}

// named above: transport/webSocket
export declare const webSocket: {
  (): Connector<Socket.WebSocketConstructor, Transport | Subscriptions>;
  (url: Url | URL, options?: SocketOptions): Connector<Socket.WebSocketConstructor, Transport | Subscriptions>;
};

// named above: transport/weighted
export declare const weighted: <const Members extends ReadonlyArray<Connector<any, any>>>(members: { readonly [K in keyof Members]: readonly [connector: Members[K], weight: number]; }, options?: Retrying) => Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>>;

// named above: transport/wrap
export declare const wrap: <Model = undefined, R = never, RInit = never>(wrapping: {
  readonly init?: (where: {
    readonly chain: Chain;
    readonly transport: string;
  }) => Effect.Effect<Model, never, RInit | Scope.Scope>;
  readonly request: (request: Request, next: (request: Request) => Effect.Effect<unknown, Error>, self: Self<Model>) => Effect.Effect<unknown, Error, R>;
}) => Wrap<R | Exclude<RInit, Scope.Scope>>;
export type { Self, Wrap };

// named above: transport/wrapSubscriptions
export declare const wrapSubscriptions: <Model = undefined, R = never, RInit = never>(wrapping: {
  readonly init?: (where: {
    readonly chain: Chain;
    readonly transport: string;
  }) => Effect.Effect<Model, never, RInit | Scope.Scope>;
  readonly subscribe: (params: ReadonlyArray<unknown>, next: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>, self: Self<Model>) => Stream.Stream<Opened, Error, R>;
}) => Wrap<R | Exclude<RInit, Scope.Scope>>;

// named above: tx/errors
declare const TxUnexplained_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxUnexplained";
} & Readonly<A>;
export declare class TxUnexplained extends TxUnexplained_base<{
  readonly replay: "inconclusive" | "unanswered";
  readonly likely?: {
    readonly _tag: string;
    readonly message: string;
  };
  readonly message: string;
}> {}
declare const TxDropped_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxDropped";
} & Readonly<A>;
export declare class TxDropped extends TxDropped_base<{
  readonly reason: {
    readonly _tag: "Replaced";
  } | {
    readonly _tag: "Cancelled";
  };
  readonly transaction?: Hash;
  readonly replacedBy?: Hash;
  readonly handle?: {
    readonly kind: string;
    readonly id: string;
  };
  readonly receipts: ReadonlyArray<Receipt>;
}> {
  get message(): string;
}
declare const TxLost_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxLost";
} & Readonly<A>;
export declare class TxLost extends TxLost_base<{
  readonly reason: {
    readonly _tag: "Unanswered";
  } | {
    readonly _tag: "UnknownTransaction";
    readonly nonce?: number;
  } | {
    readonly _tag: "NonceTaken";
    readonly replacedBy?: Hash;
    readonly sameCalls?: false;
  } | {
    readonly _tag: "UnknownBatch";
  } | {
    readonly _tag: "TimedOut";
  } | {
    readonly _tag: "Unreadable";
    readonly begins: string;
  };
  readonly pending?: Pending;
  readonly transaction?: Hash;
  readonly receipts: ReadonlyArray<Receipt>;
  readonly failedAt?: number;
  readonly cause?: RpcError | TransportError | SignerError;
}> {
  get message(): string;
}
export declare const isOutcome: <E>(error: E) => error is E & (Reverted<unknown> | TxDropped | DepositMissing | DepositUndelivered);
declare const TxUnsupported_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxUnsupported";
} & Readonly<A>;
export declare class TxUnsupported extends TxUnsupported_base<{
  readonly reason: {
    readonly _tag: "Atomic";
  } | {
    readonly _tag: "UpgradeRejected";
  } | {
    readonly _tag: "Capability";
  } | {
    readonly _tag: "Gas";
  } | {
    readonly _tag: "Signing";
  } | {
    readonly _tag: "Simulation";
  } | {
    readonly _tag: "Creation";
  } | {
    readonly _tag: "Replacement";
  } | {
    readonly _tag: "Read";
  } | {
    readonly _tag: "InvalidOption";
  } | {
    readonly _tag: "OtherCalls";
    readonly sent: Pending;
  };
  readonly message: string;
}> {}
declare const TxNoContract_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxNoContract";
} & Readonly<A>;
export declare class TxNoContract extends TxNoContract_base<{
  readonly to: Address;
  readonly chainId: number;
  readonly message: string;
}> {}
declare const TxPartial_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxPartial";
} & Readonly<A>;
export declare class TxPartial extends TxPartial_base<{
  readonly sent: Transactions;
  readonly receipts: ReadonlyArray<Receipt>;
  readonly failedAt: number;
  readonly cause: SignerRejected | SignerError | TxUnsupported | TxNoContract | Reverted<unknown> | AbiError | RpcError | TransportError;
}> {
  get message(): string;
}
declare const TxOnceError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "TxOnceError";
} & Readonly<A>;
export declare class TxOnceError extends TxOnceError_base<{
  readonly message: string;
  readonly cause: unknown;
}> {}

// named above: tx/estimate
export declare const estimate: <const I extends Sendable | ReadonlyArray<Sendable>, const O extends EstimateOptions = {}>(calls: I, options?: Given<EstimateOptions, O>) => Effect.Effect<Cost<I extends ReadonlyArray<any> ? ReadonlyArray<EstimatedFields> : readonly [EstimatedFields]>, Reverted<Reverts<I>> | Fails<I> | TxUnsupported | SignerError | AbiError | Error, Transport | (O extends {
  readonly from: Address;
} ? never : Sender)>;

// named above: tx/json
export declare const toJson: (pending: Pending) => string;
export declare const id: (pending: Pending) => string;
export declare const fromJson: (stored: string | null | undefined) => Effect.Effect<Option.Option<Pending>, TxLost>;

// named above: tx/once
export declare const sendOnce: <const I extends Sendable | ReadonlyArray<Sendable>, Needs = never>(calls: I, options: SendOnceOptions<Needs>) => Effect.Effect<Effect.Success<ReturnType<typeof send<I>>>, Effect.Error<ReturnType<typeof send<I>>> | TransportUnknownChain | TxOnceError, Once | Sender | Transport | NoInfer<Needs>>;
export declare const forget: (key: string) => Effect.Effect<void, TxOnceError, Once>;

// named above: tx/once/service
interface Service {
  readonly claim: (key: string, text: string) => Effect.Effect<string | undefined, TxOnceError, Scope.Scope>;
  readonly swap: (key: string, was: string, text: string | undefined) => Effect.Effect<boolean, TxOnceError>;
}
export interface Steps<E1, R1, E2, R2> {
  readonly claim: (key: string, text: string) => Effect.Effect<string | null | undefined, E1, R1>;
  readonly swap: (key: string, was: string, text: string | undefined) => Effect.Effect<boolean, E2, R2>;
}
declare const Once_base: Context.ServiceClass<Once, "@ethect/core/Tx/Once", Service>;
export declare class Once extends Once_base {
  static readonly page: Layer.Layer<Once>;
  static readonly stored: Layer.Layer<Once, never, KeyValueStore.KeyValueStore>;
  static readonly make: <E1, R1, E2, R2>(steps: Steps<E1, R1, E2, R2>) => Layer.Layer<Once, never, Exclude<R1 | R2, Scope.Scope>>;
}

// named above: tx/options
export declare const Options: Context.Reference<SendOptions>;
export declare const confirmations: (depth: number | "safe" | "finalized") => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const sync: (within?: Duration.Input) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const timeout: (limit: Duration.Input) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const maxFee: (wei: bigint) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const maxGasPrice: (wei: bigint) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const batch: (mode: "auto" | "atomic" | "never") => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const from: (account: Address) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const capabilities: (asked: Asked) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const fields: (set: Fields | ReadonlyArray<Fields>) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
export declare const value: (wei: bigint) => <C extends Write<any, any, "payable", any> | Creation<any, "payable", any>>(call: C) => C;
export declare const delegate: (address: Address) => <A, E, R>(send: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R | Authorizer>;

// named above: tx/plan
export declare const plan: <const I extends Sendable | ReadonlyArray<Sendable>>(calls: I, options?: PlanOptions) => Effect.Effect<ReadonlyArray<Step<Reverts<I>, Fails<I>>>, TxUnsupported | TxNoContract | SignerError | Error, Sender | Transport>;

// named above: tx/preconfirmed
export declare const preconfirmed: {
  (transaction: Hash, options?: PreconfirmedOptions): Effect.Effect<Preconfirmed, TxUnsupported | Error, Transport>;
  (pending: Transactions, options?: PreconfirmedOptions): Effect.Effect<ReadonlyArray<Preconfirmed>, TxUnsupported | TransportUnknownChain | Error, Transport>;
  (pending: Pending, options?: PreconfirmedOptions): Effect.Effect<ReadonlyArray<Preconfirmed>, TxUnsupported | TransportUnknownChain | SignerError | Error, Sender | Transport>;
};

// named above: tx/prepare
export declare const prepare: <const I extends Sendable | ReadonlyArray<Sendable>, const O extends EstimateOptions = {}>(calls: I, options?: Given<EstimateOptions, O>) => Effect.Effect<I extends ReadonlyArray<any> ? ReadonlyArray<Prepared> : Prepared, Reverted<Reverts<I>> | Fails<I> | TxUnsupported | TxNoContract | SignerError | AbiError | Error, Transport | (O extends {
  readonly from: Address;
} ? never : Sender)>;

// named above: tx/receipt
export declare const receipt: <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly []>(transaction: Hash, options?: ReceiptOptions<Errors>) => Effect.Effect<Option.Option<Receipt>, Reverted<InstanceType<Errors[number]>> | Error, Transport>;

// named above: tx/replace
export declare const speedUp: <E = never, R = never>(pending: Pending, options?: ReplaceOptions & OnSigned<E, R>) => Effect.Effect<Transactions, SignerRejected | TxUnsupported | TxLost | TxPartial | SignerError | Error | NoInfer<E>, Sender | Transport | NoInfer<R>>;
export declare const cancel: <E = never, R = never>(pending: Pending, options?: ReplaceOptions & OnSigned<E, R>) => Effect.Effect<Transactions, SignerRejected | TxUnsupported | TxLost | TxPartial | SignerError | Error | NoInfer<E>, Sender | Transport | NoInfer<R>>;

// named above: tx/send
export declare const send: <const I extends Sendable | ReadonlyArray<Sendable>, Unsaved = never, Requires = never>(calls: I, options?: SendOptions & OnSigned<Unsaved, Requires>) => Effect.Effect<I extends ReadonlyArray<unknown> ? ReadonlyArray<Receipt> : Receipt, Failure<Reverts<I>, Fails<I>> | NoInfer<Unsaved>, Sender | Transport | NoInfer<Requires>>;

// named above: tx/signed
export declare const fromSigned: ({ raw, hash, nonce, from, chainId }: Signed) => Transactions;

// named above: tx/simulate/preview
export declare const preview: <const I extends Simulatable | ReadonlyArray<Simulatable>, const O extends PreviewOptions = {}>(calls: I, options?: Given<PreviewOptions, O>) => Effect.Effect<Preview<I extends ReadonlyArray<unknown> ? I : readonly [I], O extends {
  readonly metadata: infer M extends boolean;
} ? M : "metadata" extends keyof O ? boolean : false>, Reverted<Reverts<I>> | Fails<I> | TxUnsupported | AbiError | Error | (O extends {
  readonly from: Address;
} ? never : SignerError), Transport | (O extends {
  readonly from: Address;
} ? never : Sender)>;
export type { Approval, Change, Preview, PreviewOptions, Unread };

// named above: tx/simulate/simulate
export declare const simulate: <const I extends Simulatable | ReadonlyArray<Simulatable>, const O extends SimulateOptions = {}>(calls: I, options?: Given<SimulateOptions, O>) => Effect.Effect<Simulation<I extends ReadonlyArray<unknown> ? I : readonly [I], O extends {
  readonly method: "simulateV1";
} ? never : undefined>, Reverted<Reverts<I>> | Fails<I> | TxUnsupported | AbiError | Error | (O extends {
  readonly from: Address;
} ? never : SignerError), Transport | (O extends {
  readonly from: Address;
} ? never : Sender)>;
export type { SimulateOptions, Simulation };

// named above: tx/simulate/simulateBlocks
export declare const simulateBlocks: <const B extends ReadonlyArray<SimulatedBlock>, const O extends SimulateBlocksOptions = {}>(blocks: B & { readonly [I in keyof B]: { readonly [K in Exclude<keyof B[I], keyof SimulatedBlock>]: never; }; }, options?: Given<SimulateBlocksOptions, O>) => Effect.Effect<{ readonly [I in keyof B]: Pick<Simulation<B[I]["calls"]>, "results">; }, Reverted<Reverts<B[number]["calls"][number]>> | Fails<B[number]["calls"][number]> | TxUnsupported | AbiError | Error | (O extends {
  readonly from: Address;
} ? never : SignerError), Transport | (O extends {
  readonly from: Address;
} ? never : Sender)>;

// named above: tx/submit
export declare const submit: <const I extends Step<any, any> | Sendable | ReadonlyArray<Sendable>, Unsaved = never, Needs = never>(step: I, options?: (I extends Step<any, any> ? SubmitOptions : SubmitCallsOptions) & OnSigned<Unsaved, Needs>) => Effect.Effect<Pending, SignerRejected | TxUnsupported | TxNoContract | TxPartial | TxLost | Reverted<I extends Step<infer E, any> ? E : Reverts<I>> | (I extends Step<any, infer F> ? F : Fails<I>) | NoInfer<Unsaved> | AbiError | SignerError | Error, Sender | Transport | NoInfer<Needs>>;

// named above: tx/unsent
export declare const isUnsent: (error: unknown) => boolean;

// named above: tx/wait
export declare const wait: {
  <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [], const Calls extends Sendable | ReadonlyArray<Sendable> = readonly []>(transaction: Hash, options?: WaitOptions<Errors, Calls>): Effect.Effect<Receipt, Reverted<InstanceType<Errors[number]> | Reverts<Calls>> | TxDropped | TxLost | TxUnsupported | Error, Transport>;
  <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [], const Calls extends Sendable | ReadonlyArray<Sendable> = readonly []>(pending: Transactions, options?: WaitOptions<Errors, Calls>): Effect.Effect<ReadonlyArray<Receipt>, Reverted<InstanceType<Errors[number]> | Reverts<Calls>> | TxDropped | TxLost | TxUnsupported | TransportUnknownChain | Error, Transport>;
  <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly [], const Calls extends Sendable | ReadonlyArray<Sendable> = readonly []>(pending: Pending, options?: WaitOptions<Errors, Calls>): Effect.Effect<ReadonlyArray<Receipt>, Reverted<InstanceType<Errors[number]> | Reverts<Calls>> | TxDropped | TxLost | TxUnsupported | TransportUnknownChain | SignerError | Error, Sender | Transport>;
  (pending: Pending): Effect.Effect<ReadonlyArray<Receipt>, Reverted<never> | TxDropped | TxLost | TxUnsupported | TransportUnknownChain | SignerError | Error, Sender | Transport>;
};

// named above: wallets/browser
export declare const browser: Layer.Layer<Wallets>;

// named above: wallets/connection/cookie
export declare const fromCookie: (cookies: string | null | undefined, options?: {
  readonly name?: string;
}) => Disconnected | Reconnecting;
export declare const toCookie: (state: State, options?: CookieOptions) => string;

// named above: wallets/connection/json
export declare const toJson: (state: State) => string;
export declare const fromJson: (text: string | null | undefined) => Disconnected | Reconnecting;

// named above: wallets/connection/layer
export interface Options {
  readonly initial?: State;
  readonly reconnectTimeout?: Duration.Input;
}
export declare const layer: (options?: Options) => Layer.Layer<Connection, never, Wallets>;

// named above: wallets/connection/page
export declare const page: <E = never, R = never>(options: WalletOptions & {
  readonly wallets: Layer.Layer<Wallets, E, R>;
  readonly remember?: boolean | CookieOptions;
  readonly reconnectTimeout?: Duration.Input;
}) => Layer.Layer<Signer | Sender | Connection | Wallets, E, R>;

// named above: wallets/connection/remembered
export declare const remembered: (options?: CookieOptions & {
  readonly reconnectTimeout?: Duration.Input;
}) => Layer.Layer<Connection, never, Wallets>;

// named above: wallets/connection/service
declare const Connection_base: Context.ServiceClass<Connection, "@ethect/core/Connection", {
  readonly get: Effect.Effect<State>;
  readonly changes: Stream.Stream<State>;
  readonly waiting: Stream.Stream<Option.Option<Waiting>>;
  readonly connect: (wallet: Wallet, accounts?: Effect.Effect<ReadonlyArray<Address>, Error, Transport>) => Effect.Effect<Connected, SignerRejected | SignerError>;
  readonly prompt: <A, E, R>(wallet: Wallet, asks: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly cancel: Effect.Effect<void>;
  readonly reconnect: Effect.Effect<State>;
  readonly disconnect: Effect.Effect<void>;
  readonly switchChain: (chain: number | Chain) => Effect.Effect<void, SignerRejected | SignerError>;
  readonly session: Effect.Effect<Session, SignerError>;
  readonly openSession: Effect.Effect<Session, SignerError>;
}>;
export declare class Connection extends Connection_base {}
export type { Session };

// named above: wallets/revoking
export declare const revoking: (wallet: Wallet) => Wallet;

// named above: wallets/service
declare const WalletsError_base: new <A extends Record<string, any> = {}>(args: import("effect/Types").VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => import("effect/Cause").YieldableError & {
  readonly _tag: "WalletsError";
} & Readonly<A>;
export declare class WalletsError extends WalletsError_base<{
  readonly reason: {
    readonly _tag: "Unreachable";
  } | {
    readonly _tag: "Unexpected";
  };
  readonly message: string;
  readonly cause?: unknown;
}> {}
declare const Wallets_base: Context.ServiceClass<Wallets, "@ethect/core/Wallets", {
  readonly get: Effect.Effect<ReadonlyArray<Wallet>>;
  readonly changes: Stream.Stream<ReadonlyArray<Wallet>>;
  readonly more?: Effect.Effect<void, WalletsError>;
}>;
export declare class Wallets extends Wallets_base {}
export type { Wallet };

// named above: wallets/sources
export declare const of: (wallets: ReadonlyArray<Wallet>) => Layer.Layer<Wallets>;
export declare const all: <const Sources extends ReadonlyArray<Layer.Layer<Wallets, any, any>>>(sources: Sources) => Layer.Layer<Wallets, Layer.Error<Sources[number]>, Layer.Services<Sources[number]>>;
export declare const map: (change: (wallet: Wallet) => Wallet) => <E, R>(source: Layer.Layer<Wallets, E, R>) => Layer.Layer<Wallets, E, R>;

// named above: wallets/storage
export declare const storage: Layer.Layer<KeyValueStore.KeyValueStore>;
