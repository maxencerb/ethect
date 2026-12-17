import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, type Layer, type Option } from "effect";
import type { HttpClient } from "effect/http";
import {
  Address,
  type Call,
  type RpcError,
  type Transport,
  type TransportError,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";

type Failure = Ens.Error | RpcError.RpcError | TransportError.TransportError;
const user = Address.zero;

// The assertions are checked by `vp check`: the effects built here are never run.
describe("the types of Ens", () => {
  it("a lookup gives an option, fails with a value, and needs the names", () => {
    expectTypeOf(Ens.address("vitalik.eth")).toEqualTypeOf<
      Effect.Effect<Option.Option<Address.Address>, Failure, Ens.Ens>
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
  });

  it("a chain is an option of an address and of a primary name", () => {
    expectTypeOf(Ens.address).toBeCallableWith("vitalik.eth", { chainId: 1 });
    expectTypeOf(Ens.name).toBeCallableWith(user, { chainId: 8453 });
    // @ts-expect-error a coin type is not written: the chain is asked for
    void Ens.address("vitalik.eth", { coinType: 60 });
    // @ts-expect-error a name is never an address: resolving is a step of its own
    void Ens.name("vitalik.eth");
    // @ts-expect-error a text record has a key
    void Ens.text("vitalik.eth");
  });

  it("the layer needs a transport of its own, a reader and an HTTP client, and cannot fail to be built", () => {
    expectTypeOf(Ens.layer()).toEqualTypeOf<
      Layer.Layer<Ens.Ens, never, Transport.Transport | HttpClient.HttpClient | Call.Reader>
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
        Option.Option<Address.Address> | "InvalidName" | "Gateway" | "Resolver",
        RpcError.RpcError | TransportError.TransportError,
        Ens.Ens
      >
    >();
  });

  it("the service is what another naming system provides", () => {
    expectTypeOf<Ens.Ens["Service"]["address"]>().returns.toEqualTypeOf<
      Effect.Effect<Option.Option<Address.Address>, Failure>
    >();
  });
});
