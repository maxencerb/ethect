/** The names, as an application reads them: from the entry point of their own. */
import {
  type Address,
  type Call,
  type Hex,
  type RpcError,
  Transport,
  type TransportError,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { TestEns } from "@ethect/core/testing";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

declare const user: Address.Address;

type Failure = Ens.Error | RpcError.RpcError | TransportError.TransportError;
type Lookup<A> = Effect.Effect<Option.Option<A>, Failure, Ens.Ens>;

// --- the layer: a transport and a reader of its own ---
expectType<
  Same<
    ReturnType<typeof Ens.layer>,
    Layer.Layer<Ens.Ens, never, Transport.Transport | Call.Reader | HttpClient.HttpClient>
  >
>();

export const Names = Ens.layer({
  gateways: { ipfs: "https://ipfs.example", arweave: "https://arweave.example" },
}).pipe(
  Layer.provide(Transport.layer(mainnet.pipe(Transport.http("https://mainnet.example")))),
  Layer.provide(FetchHttpClient.layer),
);
// the transport is built when the layer is: a node on another chain fails there
expectType<Same<typeof Names, Layer.Layer<Ens.Ens, Transport.UnknownChain>>>();

// another chain's resolver, or a test's
export const elsewhere = Ens.layer({ resolver: user }).pipe(Layer.provide(FetchHttpClient.layer));
export const named = Ens.layer({ hosts: ["api.coinbase.com"] }).pipe(
  Layer.provide(FetchHttpClient.layer),
);
// @ts-expect-error a list of hosts, not one
Ens.layer({ hosts: "api.coinbase.com" });

// --- the lookups: an option, and failures that are values ---
expectType<Same<ReturnType<typeof Ens.lookup>, Lookup<Ens.Account>>>();
expectType<Same<ReturnType<typeof Ens.address>, Lookup<Address.Address>>>();
expectType<Same<ReturnType<typeof Ens.name>, Lookup<string>>>();
expectType<Same<ReturnType<typeof Ens.text>, Lookup<string>>>();
expectType<Same<ReturnType<typeof Ens.avatar>, Lookup<string>>>();
expectType<Same<ReturnType<typeof Ens.resolver>, Lookup<Ens.Resolver>>>();
expectType<Same<ReturnType<typeof Ens.records>, Effect.Effect<Ens.Records, Failure, Ens.Ens>>>();
expectType<Same<ReturnType<typeof Ens.canWrite>, Effect.Effect<boolean, Failure, Ens.Ens>>>();
expectType<Same<ReturnType<typeof Ens.normalize>, Effect.Effect<string, Ens.Error>>>();
expectType<Same<ReturnType<typeof Ens.namehash>, Effect.Effect<Hex.Hex, Ens.Error>>>();

export const onBase = Ens.address("jesse.base.eth", { chainId: 8453 });
export const onBitcoin = Ens.address("vitalik.eth", { coinType: 0n });
expectType<Same<typeof onBase, Lookup<Address.Address>>>();
expectType<Same<typeof onBitcoin, Lookup<Hex.Hex>>>();
// passed as it is, it gives the address on Ethereum
export const passed = Effect.succeed("vitalik.eth").pipe(Effect.flatMap(Ens.address));
expectType<Same<typeof passed, Lookup<Address.Address>>>();
// what a program exports around it keeps both types
export const around = <A>(of: (script: Hex.Hex) => A) =>
  Ens.address("vitalik.eth", { coinType: 0n }).pipe(Effect.map(Option.map(of)));
expectType<Same<ReturnType<typeof around<number>>, Lookup<number>>>();
export const primaryOnBase = Ens.name(user, { chainId: 8453 });

// @ts-expect-error a name is not an address: `Ens.name` takes what `Ens.address` gives
Ens.name("vitalik.eth");
// @ts-expect-error a coin type is a bigint: a chain id, a number, does not go in its place
Ens.address("vitalik.eth", { coinType: 8453 });
// @ts-expect-error a chain id is a number
Ens.address("vitalik.eth", { chainId: 8453n });
const both = { chainId: 8453, coinType: 0n };
// @ts-expect-error one chain is asked for: by its id, or by its coin type
Ens.address("vitalik.eth", both);
// @ts-expect-error a chain id is a number
Ens.name(user, { chainId: 8453n });
// @ts-expect-error the gateways are for IPFS and Arweave
Ens.layer({ gateways: { swarm: "https://swarm.example" } });

// A form that takes a name or an address: no answer is not a failure.
export const recipient = (typed: string) =>
  Ens.address(typed).pipe(
    Effect.map(Option.match({ onNone: () => "no address" as const, onSome: (address) => address })),
    Effect.catchTag("EnsError", (error) =>
      Effect.succeed(
        error.reason._tag === "InvalidName" ? ("not a name" as const) : ("try again" as const),
      ),
    ),
  );
expectType<
  Same<
    ReturnType<typeof recipient>,
    Effect.Effect<
      Address.Address | "no address" | "not a name" | "try again",
      RpcError.RpcError | TransportError.TransportError,
      Ens.Ens
    >
  >
>();

// A test writes the names it needs, and another naming system is a contract: `resolver`, above.
export const fixed = TestEns.layer({
  "alice.eth": { address: user, chainId: { 8453: user }, text: { url: "https://alice.example" } },
});
expectType<Same<typeof fixed, Layer.Layer<Ens.Ens, Ens.Error>>>();
// @ts-expect-error the service is opaque: a layer of the library makes it
Layer.succeed(Ens.Ens)({ address: () => Effect.succeedNone });
