/** The fixtures of a test file: it imports `@ethect/core/testing`, and never `@ethect/core`. */
import { AnvilNode, MockProvider, TestSafe, TestSigner, TestWallet } from "@ethect/core/testing";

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
// a Safe around the page, whose failures are named by its module alone
export const safe = TestSafe.make({ threshold: 1 });
export const confirming = (page: TestSafe.TestSafe) => page.confirm;
export const mistake = (error: TestSafe.Error) => error.message;
