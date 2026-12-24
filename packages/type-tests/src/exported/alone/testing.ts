/** The fixtures of a test file: it imports `@ethect/core/testing`, and never `@ethect/core`. */
import {
  AnvilNode,
  MockProvider,
  TestBundler,
  TestPasskey,
  TestSigner,
  TestWallet,
} from "@ethect/core/testing";

export const node = AnvilNode.layer();
export const signer = TestSigner.layer();
export const signerOf = (options: TestSigner.Options) => TestSigner.layer(options);
export const wallet = TestWallet.make;
export const provider = MockProvider.make;
// the wallets as they really answer, and a test wallet like one of them
export const profiles = TestWallet.profiles;
export const ambire = TestWallet.profiles.ambire;
export const locked = (options: TestWallet.Options) =>
  TestWallet.make({
    ...options,
    like: TestWallet.profiles.ambire,
    silent: ["wallet_getCapabilities"],
  });
// what a test does to a node that runs: a reorg, and Multicall3 where every chain has it
export const reorg = AnvilNode.reorg(1);
export const multicall3 = AnvilNode.placeMulticall3();
// what runs smart accounts in a test: a bundler over the node, and passkeys with no browser
export const bundler = TestBundler.layer({ manual: true });
export const bundled = TestBundler.bundle;
export const placed = (code: Parameters<typeof TestBundler.deployEntryPoint>[1]) =>
  TestBundler.deployEntryPoint("0.8", code);
export const passkeys = TestPasskey.layer({ approve: ({ kind }) => kind === "create" });
