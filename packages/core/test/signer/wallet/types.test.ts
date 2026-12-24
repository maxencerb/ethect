import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Effect, Layer, type Scope } from "effect";
import { type Call, Eip1193, Signer, Transport } from "../../../src/index.ts";
import type { Both } from "../../../src/signer/service.ts";
import { make, signer } from "../../../src/signer/wallet/make.ts";
import { MockProvider } from "../../../src/testing.ts";

const provider = MockProvider.make([]);

// The assertions are checked by `vp check`: nothing built here is ever run.
describe("types of the wallet signer", () => {
  it("is a signer that needs nothing and cannot fail to be built", () => {
    expectTypeOf(Signer.wallet(provider)).toEqualTypeOf<
      Layer.Layer<Signer.Signer | Signer.Sender>
    >();
    expectTypeOf(Signer.wallet).toBeCallableWith(provider, { onWrongChain: "switch" });
    expectTypeOf(Signer.wallet).toBeCallableWith(provider, { onWrongChain: "fail" });
    expectTypeOf(Signer.wallet).toBeCallableWith(provider, {});
    // @ts-expect-error a wallet switches or fails: it does not ignore the chain
    void Signer.wallet(provider, { onWrongChain: "ignore" });
    // @ts-expect-error a provider has `request`, `on` and `removeListener`
    void Signer.wallet({ request: () => Promise.resolve(null) });
    // @ts-expect-error a wallet holds its own key: none is given
    void Signer.wallet(provider, { privateKey: "0x01" });
  });

  it("goes beside the transport of the application, and replaces none", () => {
    const Dapp = Layer.merge(Eip1193.layer(provider), Signer.wallet(provider));
    expectTypeOf(Dapp).toEqualTypeOf<
      Layer.Layer<
        Transport.Transport | Transport.Subscriptions | Call.Reader | Signer.Signer | Signer.Sender
      >
    >();
    // alone it provides no transport: a program that reads still needs its node
    expectTypeOf<Layer.Success<ReturnType<typeof Signer.wallet>>>().toEqualTypeOf<
      Signer.Signer | Signer.Sender
    >();
  });

  it("builds its service from a provider, in a scope", () => {
    expectTypeOf(make(provider)).toEqualTypeOf<Effect.Effect<Both, never, Scope.Scope>>();
    expectTypeOf(signer(provider)).toEqualTypeOf<
      Effect.Effect<Signer.Signer["Service"], never, Scope.Scope>
    >();
    expectTypeOf(make).toBeCallableWith(provider, { onWrongChain: "fail" });
    expectTypeOf<Signer.WalletOptions>().toEqualTypeOf<
      NonNullable<Parameters<typeof Signer.wallet>[1]>
    >();
  });
});
