/**
 * What the guides about a payment share: a token, a wallet of the first account in a browser, and the
 * files of a page over `guides/wallet-selection`, loaded again for each visit.
 */
import { Deferred, Effect } from "effect";
import type { Address, Eip1193 } from "../../src/index.ts";
import { AnvilNode, TestWallet } from "../../src/testing.ts";
import { programs } from "../harness/page.ts";
import { setup } from "../tx/kit.ts";
import { browser } from "./browser.ts";
import { asked } from "./ethect.ts";

const PICKER = ["app.ts", "wallet.ts", "ethect.tsx", "Account.tsx", "WalletPicker.tsx"];

export interface Options extends Omit<TestWallet.Options, "accounts"> {
  /** What the wallet does of a transaction, in place of sending it. */
  readonly sends?: (send: () => Promise<unknown>) => Promise<unknown>;
}

type Runtime = { readonly runtime: { readonly disposeEffect: Effect.Effect<void> } };

/** A person who answers a request to send when the test says so. */
export const slowly = Effect.gen(function* () {
  const asked = yield* Deferred.make<void>();
  const answer = yield* Deferred.make<boolean>();
  const isSend = ({ method }: { readonly method: string }) =>
    method === "eth_sendTransaction" || method === "wallet_sendCalls";
  return {
    asked: Deferred.await(asked),
    say: (yes: boolean) => Deferred.succeed(answer, yes),
    approve: (request: { readonly method: string }) =>
      isSend(request)
        ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer))
        : Effect.succeed(true),
  };
});

export const dapp = Effect.fnUntraced(function* ({ sends, ...options }: Options) {
  const { alice, bob, token, vault } = yield* setup;
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const wallet = yield* TestWallet.make({ accounts: [alice], ...options });
  const { provider } = wallet;
  const answers: Eip1193.Provider = {
    request: (args) =>
      args.method === "eth_sendTransaction" && sends
        ? sends(() => provider.request(args))
        : provider.request(args),
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  };
  const page = yield* browser({ wallets: [{ ...wallet, provider: answers }] });

  // the node of the page, that a test takes away: the wallet has its own
  let isUp = true;
  const before = globalThis.fetch;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      globalThis.fetch = (...args) =>
        isUp ? before(...args) : Promise.reject(new TypeError("fetch failed"));
    }),
    () => Effect.sync(() => void (globalThis.fetch = before)),
  );

  /** A visit: the files of `guide`, and those of the picker it does not have, end with the scope. */
  const visit = <Exports>(
    guide: string,
    files: ReadonlyArray<string>,
    edit: (code: string) => string,
  ) =>
    programs<Exports & Runtime>(
      guide,
      [
        ...PICKER.filter((name) => !files.includes(name)).map(
          (name) => `guides/wallet-selection/${name}`,
        ),
        ...files,
      ],
      `import * as Chain from "../../../src/chain/Chain.ts";
       import { anvil } from "../../../src/chains.ts";
       export const mainnet = Chain.make({
         ...anvil, name: "Ethereum", blockTime: "10 millis", rpc: { http: [${JSON.stringify(httpUrl)}] },
       });`,
      {},
      // Two clicks of one page share an answer: a page that is loaded again has a `Tx.Once` of its own.
      (code) =>
        edit(code).replace(
          "Layer.merge(Tx.Once.page)",
          "Layer.merge(Layer.provide(Layer.effect(Tx.Once)(Tx.Once.useSync((once) => ({ ...once }))), Tx.Once.page))",
        ),
    ).pipe(Effect.tap(({ runtime }) => Effect.addFinalizer(() => runtime.disposeEffect)));

  return {
    alice,
    bob,
    token: token as Address.Address,
    vault: vault as Address.Address,
    wallet,
    page,
    visit,
    /** Whether the node of the page answers. */
    up: (now: boolean) => Effect.sync(() => void (isUp = now)),
    /** How many times the wallet was asked to send. */
    prompts: Effect.map(
      asked(wallet),
      (methods) =>
        methods.filter((one) => one === "eth_sendTransaction" || one === "wallet_sendCalls").length,
    ),
  };
});
