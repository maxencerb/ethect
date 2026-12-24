/** The wallet and the signer of the testing kit, as a test of an application uses them. */
import { Address, type Eip1193, type Signer, type Transport, type Wallets } from "@ethect/core";
import { TestSigner, TestWallet } from "@ethect/core/testing";
import { Effect, type Layer, type Scope } from "effect";
import { expectType, type Same } from "./assert.js";

export const wallet = TestWallet.make({
  accounts: [Address.zero],
  atomic: "ready",
  approve: ({ method }) => Effect.succeed(method !== "eth_sendTransaction"),
  chains: [31337],
});
// over the node in context, undone with the scope, and it cannot fail to be made
expectType<
  Same<
    typeof wallet,
    Effect.Effect<TestWallet.TestWallet, never, Transport.Transport | Scope.Scope>
  >
>();
expectType<Same<TestWallet.TestWallet["provider"], Eip1193.Provider>>();
expectType<Same<TestWallet.TestWallet["wallet"], Wallets.Wallet>>();
expectType<Same<TestWallet.TestWallet["disconnect"], Effect.Effect<void>>>();
expectType<Same<ReturnType<TestWallet.TestWallet["listenerCount"]>, Effect.Effect<number>>>();

// a user who takes their time, and a wallet over the nodes of several chains
export const everywhere = TestWallet.onChains({
  accounts: [Address.zero],
  chains: [1, 8453],
  approve: ({ method }) => Effect.succeed(method === "personal_sign"),
});
expectType<
  Same<
    typeof everywhere,
    Effect.Effect<TestWallet.TestWallet, never, Transport.Chains | Scope.Scope>
  >
>();

// a wallet as one really answers, locked until the test unlocks it
export const ambire = TestWallet.make({
  accounts: [Address.zero],
  like: TestWallet.profiles.ambire,
  silent: ["wallet_getCapabilities"],
});
expectType<Same<typeof ambire, typeof wallet>>();
expectType<Same<TestWallet.TestWallet["unlock"], Effect.Effect<void>>>();
expectType<Same<NonNullable<TestWallet.Options["like"]>, TestWallet.Profile>>();
expectType<
  Same<TestWallet.Profile["_tag"], "Ambire" | "MetaMask" | "Rainbow" | "Rabby" | "Safe">
>();
// a profile is data: MetaMask on a chain of its EIP-7702 list
export const listed: TestWallet.Profile = { ...TestWallet.profiles.metamask, eip7702: [8453] };

// @ts-expect-error a profile is one of the wallets read
TestWallet.make({ accounts: [Address.zero], like: { _tag: "Phantom", release: "", sources: [] } });
// @ts-expect-error an account is a validated address
TestWallet.make({ accounts: ["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"] });
// @ts-expect-error it holds accounts, and takes no key
TestWallet.make({ accounts: [Address.zero], privateKey: "0x01" });

// a wallet a page does not know, whose user takes their time, as it was before a reload
export const visited = (memory: TestWallet.Memory | null) =>
  TestWallet.make({
    accounts: TestSigner.accounts,
    permitted: false,
    approve: () => Effect.never,
    memory,
  });
expectType<Same<ReturnType<typeof visited>, typeof wallet>>();
expectType<Same<TestWallet.TestWallet["memory"], Effect.Effect<TestWallet.Memory>>>();
expectType<
  Same<
    NonNullable<TestWallet.Options["approve"]>,
    (request: TestWallet.Request) => boolean | Effect.Effect<boolean>
  >
>();
// in the list of a page, for as long as the scope
export const announced = Effect.flatMap(wallet, (made) =>
  TestWallet.announce(made, { name: "Local wallet" }),
);
expectType<Same<typeof announced, Effect.Effect<void, never, Transport.Transport | Scope.Scope>>>();

// the ten accounts of anvil: none of them may be missing
export const [alice, bob] = TestSigner.accounts;
expectType<Same<typeof alice, Address.Address>>();
expectType<Same<(typeof TestSigner.accounts)["length"], 10>>();
// @ts-expect-error there is no eleventh
void TestSigner.accounts[10];

export const signer = TestSigner.layer({ atomic: "supported", unattended: true });
// a signer that needs nothing, not even a transport: it uses the one of whoever sends
expectType<Same<typeof signer, Layer.Layer<Signer.Signer | Signer.Sender>>>();
expectType<Same<ReturnType<typeof TestSigner.layer>, Layer.Layer<Signer.Signer | Signer.Sender>>>();
expectType<Same<NonNullable<TestSigner.Options["accounts"]>, ReadonlyArray<Address.Address>>>();

// @ts-expect-error a signer runs several calls as one or does not: `"none"` is a wallet's
TestSigner.layer({ atomic: "none" });
// @ts-expect-error it holds accounts, and takes no key
TestSigner.layer({ privateKey: "0x01" });
