/** The fixtures of a test file: it imports `@ethect/core/testing`, and never `@ethect/core`. */
import { AnvilNode, MockProvider, TestSigner, TestWallet } from "@ethect/core/testing";

export const node = AnvilNode.layer();
export const signer = TestSigner.layer();
export const signerOf = (options: TestSigner.Options) => TestSigner.layer(options);
export const wallet = TestWallet.make;
export const provider = MockProvider.make;
// what a test does to a node that runs: a reorg, and Multicall3 where every chain has it
export const reorg = AnvilNode.reorg(1);
export const multicall3 = AnvilNode.placeMulticall3();
