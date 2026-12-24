import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, type Layer, type Scope } from "effect";
import {
  Address,
  type Eip1193,
  type Signer,
  type Transport,
  type Wallets,
} from "../../src/index.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";

// The assertions are checked by `vp check`: the effects built here are never run.
describe("types of the testing kit", () => {
  it("a test wallet needs a node and a scope, and cannot fail to be made", () => {
    expectTypeOf(TestWallet.make({ accounts: [Address.zero] })).toEqualTypeOf<
      Effect.Effect<TestWallet.TestWallet, never, Transport.Transport | Scope.Scope>
    >();
    expectTypeOf(TestWallet.make).toBeCallableWith({
      accounts: [Address.zero],
      atomic: "none",
      approve: ({ method }) => Effect.succeed(method !== "eth_sendTransaction"),
      chains: [31337],
    });
    expectTypeOf(TestWallet.make).toBeCallableWith({
      accounts: [Address.zero],
      approve: ({ method }) => Effect.succeed(method === "personal_sign"),
    });
    // @ts-expect-error an answer cannot fail: a user says yes or no
    void TestWallet.make({ accounts: [Address.zero], approve: () => Effect.fail("no") });
    // over several nodes, it needs the chains, and is told which ones it knows
    expectTypeOf(
      TestWallet.onChains({ accounts: [Address.zero], chains: [1, 8453] }),
    ).toEqualTypeOf<Effect.Effect<TestWallet.TestWallet, never, Transport.Chains | Scope.Scope>>();
    // @ts-expect-error it starts on the first of its chains
    void TestWallet.onChains({ accounts: [Address.zero] });
    // @ts-expect-error an account is a validated address
    void TestWallet.make({ accounts: ["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"] });
    // @ts-expect-error it holds accounts, and takes no key
    void TestWallet.make({ accounts: [Address.zero], privateKey: "0x01" });
  });

  it("a test wallet is a provider, a wallet of a list, and controls that cannot fail", () => {
    expectTypeOf<TestWallet.TestWallet["provider"]>().toEqualTypeOf<Eip1193.Provider>();
    expectTypeOf<TestWallet.TestWallet["wallet"]>().toEqualTypeOf<Wallets.Wallet>();
    expectTypeOf<TestWallet.TestWallet["requests"]>().toEqualTypeOf<
      Effect.Effect<ReadonlyArray<{ readonly method: string; readonly params?: unknown }>>
    >();
    expectTypeOf<TestWallet.TestWallet["setChain"]>().returns.toEqualTypeOf<Effect.Effect<void>>();
    expectTypeOf<TestWallet.TestWallet["disconnect"]>().toEqualTypeOf<Effect.Effect<void>>();
    expectTypeOf<TestWallet.TestWallet["listenerCount"]>().returns.toEqualTypeOf<
      Effect.Effect<number>
    >();
  });

  it("a test signer is a signer that needs nothing, not even a transport", () => {
    expectTypeOf(TestSigner.layer()).toEqualTypeOf<Layer.Layer<Signer.Signer | Signer.Sender>>();
    expectTypeOf(TestSigner.layer).toBeCallableWith({
      atomic: "ready",
      unattended: true,
      accounts: [Address.zero],
    });
    // @ts-expect-error a signer runs several calls as one or does not: `"none"` is a wallet's
    void TestSigner.layer({ atomic: "none" });
    // @ts-expect-error it holds accounts, and takes no key
    void TestSigner.layer({ privateKey: "0x01" });
  });
});
