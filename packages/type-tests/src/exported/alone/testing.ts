/** The fixtures of a test file: it imports `@ethect/core/testing`, and never `@ethect/core`. */
import {
  AnvilNode,
  MockProvider,
  TestBundler,
  TestEns,
  TestPasskey,
  TestPaymaster,
  TestSafe,
  TestSigner,
  TestWallet,
} from "@ethect/core/testing";
import { Effect } from "effect";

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
// in the list of a page, and what is kept over its reload
export const announced = (announcement: TestWallet.Announcement) =>
  Effect.flatMap(TestWallet.make({ accounts: TestSigner.accounts, permitted: false }), (made) =>
    Effect.as(TestWallet.announce(made, announcement), made.memory),
  );
export const kept = (memory: TestWallet.Memory) =>
  TestWallet.make({ accounts: memory.accounts, memory });
export const answering = (approve: (request: TestWallet.Request) => Effect.Effect<boolean>) =>
  TestWallet.make({ accounts: TestSigner.accounts, approve });
export const accounts = TestSigner.accounts;
export const [alice, bob] = TestSigner.accounts;
// what a test does to a node that runs: a reorg, and Multicall3 where every chain has it
export const reorg = AnvilNode.reorg(1);
export const multicall3 = AnvilNode.placeMulticall3();
// a Safe around the page, whose failures are named by its module alone
export const safe = TestSafe.make({ threshold: 1 });
export const confirming = (page: TestSafe.TestSafe) => page.confirm;
export const mistake = (error: TestSafe.Error) => error.message;
// what runs smart accounts in a test: a bundler over the node, and passkeys with no browser
export const bundler = TestBundler.layer({ manual: true });
export const bundled = TestBundler.bundle;
export const placed = (code: Parameters<typeof TestBundler.deployEntryPoint>[1]) =>
  TestBundler.deployEntryPoint("0.8", code);
export const passkeys = TestPasskey.layer({ approve: ({ kind }) => kind === "create" });
export const paymaster = TestPaymaster.layer({ approve: ({ operation }) => operation.nonce < 3n });
// the names of a test, around a table it is given
export const names = TestEns.layer({ "alice.eth": { address: alice } });
export const namesOf = (entry: TestEns.Entry) => TestEns.layer({ "alice.eth": entry });
