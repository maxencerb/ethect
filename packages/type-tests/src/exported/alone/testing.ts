/** The fixtures of a test file: it imports `@ethect/core/testing`, and never `@ethect/core`. */
import { AnvilNode, MockProvider, TestSigner, TestWallet } from "@ethect/core/testing";

export const node = AnvilNode.layer();
export const signer = TestSigner.layer();
export const signerOf = (options: TestSigner.Options) => TestSigner.layer(options);
export const wallet = TestWallet.make;
export const provider = MockProvider.make;
