import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, type Option } from "effect";
import type { HttpClient } from "effect/http";
import {
  Address,
  type Call,
  type Hex,
  type RpcError,
  type Transport,
  type TransportError,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { TestEns } from "../../src/testing.ts";

type Failure = Ens.Error | RpcError.RpcError | TransportError.TransportError;
const user = Address.zero;

// The assertions are checked by `vp check`: the effects built here are never run.
describe("the types of Ens", () => {
  it("a lookup gives an option, fails with a value, and needs the names", () => {
    expectTypeOf(Ens.address("vitalik.eth")).toEqualTypeOf<
      Effect.Effect<Option.Option<Address.Address>, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.lookup("vitalik.eth")).toEqualTypeOf<
      Effect.Effect<Option.Option<Ens.Account>, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.name(user)).toEqualTypeOf<
      Effect.Effect<Option.Option<string>, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.text("vitalik.eth", "url")).toEqualTypeOf<
      Effect.Effect<Option.Option<string>, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.avatar("vitalik.eth")).toEqualTypeOf<
      Effect.Effect<Option.Option<string>, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.resolver("vitalik.eth")).toEqualTypeOf<
      Effect.Effect<Option.Option<Ens.Resolver>, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.records("vitalik.eth")).toEqualTypeOf<
      Effect.Effect<Ens.Records, Failure, Ens.Ens>
    >();
    expectTypeOf(Ens.canWrite("vitalik.eth", user)).toEqualTypeOf<
      Effect.Effect<boolean, Failure, Ens.Ens>
    >();
  });

  it("the spelling and the node of a name need nothing, and fail only for the name", () => {
    expectTypeOf(Ens.normalize("Alice.ETH")).toEqualTypeOf<Effect.Effect<string, Ens.Error>>();
    expectTypeOf(Ens.namehash("Alice.ETH")).toEqualTypeOf<Effect.Effect<Hex.Hex, Ens.Error>>();
  });

  it("a chain is an option of an address and of a primary name", () => {
    expectTypeOf(Ens.address).toBeCallableWith("vitalik.eth", { chainId: 1 });
    expectTypeOf(Ens.name).toBeCallableWith(user, { chainId: 8453 });
    expectTypeOf(Ens.address("vitalik.eth", { chainId: 8453 })).toEqualTypeOf<
      Effect.Effect<Option.Option<Address.Address>, Failure, Ens.Ens>
    >();
    // @ts-expect-error a name is never an address: resolving is a step of its own
    void Ens.name("vitalik.eth");
    // @ts-expect-error a text record has a key
    void Ens.text("vitalik.eth");
  });

  it("a coin type is an option of an address, and its answer is bytes", () => {
    expectTypeOf(Ens.address("vitalik.eth", { coinType: 0n })).toEqualTypeOf<
      Effect.Effect<Option.Option<Hex.Hex>, Failure, Ens.Ens>
    >();
    // @ts-expect-error a coin type is a bigint: a chain id, a number, does not go in its place
    void Ens.address("vitalik.eth", { coinType: 8453 });
    // @ts-expect-error one chain is asked for: by its id, or by its coin type
    void Ens.address("vitalik.eth", { chainId: 8453, coinType: 0n });
    // @ts-expect-error only an EVM chain is asked for the name of an address
    void Ens.name(user, { coinType: 0n });
  });

  it("the layer needs a transport of its own, a reader and an HTTP client, and cannot fail to be built", () => {
    expectTypeOf(Ens.layer()).toEqualTypeOf<
      Layer.Layer<Ens.Ens, never, Transport.Transport | Call.Reader | HttpClient.HttpClient>
    >();
    expectTypeOf(Ens.layer).toBeCallableWith({
      resolver: user,
      gateways: { ipfs: "https://ipfs.example", arweave: "https://arweave.example" },
    });
  });

  it("a failure is told from the others by its tag, then by its reason", () => {
    const handled = Ens.address("vitalik.eth").pipe(
      Effect.catchTag("EnsError", (error) => Effect.succeed(error.reason)),
    );
    expectTypeOf(handled).toEqualTypeOf<
      Effect.Effect<
        | Option.Option<Address.Address>
        | { readonly _tag: "InvalidName" }
        | { readonly _tag: "Gateway" }
        | { readonly _tag: "Resolver" },
        RpcError.RpcError | TransportError.TransportError,
        Ens.Ens
      >
    >();
  });

  it("a layer of the library makes the service, and a program cannot write one", () => {
    // @ts-expect-error the member of it is a symbol that no module exports
    void Layer.succeed(Ens.Ens)({ address: () => Effect.succeedNone });
    // @ts-expect-error nor is it nothing
    void Layer.succeed(Ens.Ens)({});
    expectTypeOf(TestEns.layer({ "alice.eth": { address: user } })).toEqualTypeOf<
      Layer.Layer<Ens.Ens, Ens.Error>
    >();
  });

  it("an entry of a test says what a lookup asks for, and nothing else", () => {
    expectTypeOf(TestEns.layer).toBeCallableWith({
      "alice.eth": { chainId: { 8453: user }, coinType: { 0: "0x00" }, manager: user },
      "slow.eth": new Ens.Error({ reason: { _tag: "Gateway" }, message: "No answer" }),
    });
    // @ts-expect-error an avatar is a text record
    void TestEns.layer({ "alice.eth": { avatar: "https://alice.example/me.png" } });
    // @ts-expect-error an address is not any text
    void TestEns.layer({ "alice.eth": { address: "alice" } });
  });
});
