// @vitest-environment happy-dom
import { afterEach, assert, describe, it } from "@effect/vitest";
import { Effect, Layer, type ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Address, Amount, Call, type Connection, type Signer, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { TestSigner, TestWallet } from "@ethect/core/testing";
import { eventually } from "../../../core/test/guides/ethect.ts";
import * as Leased from "../../../core/test/harness/leased.ts";
import { programs } from "../../../core/test/harness/page.ts";
import type * as WalletUi from "../../src/WalletUi.ts";

// The files of `ui/guides/sign`, over the button of `ui/guides/button`. Two anvils stand for Ethereum
// and Base, and the wallet has never heard of Base.

type Page =
  | WalletUi.WalletUi
  | Connection.Connection
  | Signer.Signer
  | Signer.Sender
  | Transport.Chains;

interface Files {
  readonly runtime: ManagedRuntime.ManagedRuntime<Page, never>;
  readonly sign: Effect.Effect<string, never, Page>;
  readonly pay: (to: Address.Address) => Effect.Effect<string, never, Page>;
}

const [alice, shop] = TestSigner.accounts;

afterEach(() => {
  document.body.replaceChildren();
});

/** Presses a button of the tag, once it is there. */
const press = (name: string) => {
  const find = () =>
    [...(document.querySelector("ethect-wallet")?.shadowRoot?.querySelectorAll("button") ?? [])]
      .filter((button) => button.closest("[inert]") === null)
      .find((one) => one.getAttribute("aria-label") === name || one.textContent.includes(name));
  return Effect.andThen(
    eventually(() => find() !== undefined),
    Effect.sync(() => find()!.click()),
  );
};

/** The page, open for a person with a wallet that asks them everything. */
const visit = Effect.gen(function* () {
  const [one, two] = yield* Effect.all(
    [Leased.make({ args: ["--chain-id", "1"] }), Leased.make({ args: ["--chain-id", "8453"] })],
    { concurrency: "unbounded" },
  );
  const nodes = yield* Layer.build(
    Transport.chains([
      mainnet.pipe(Transport.http(one.httpUrl)),
      base.pipe(Transport.http(two.httpUrl)),
    ]).pipe(Layer.provide(FetchHttpClient.layer)),
  );
  const asked: Array<string> = [];
  const person = { says: true };
  const wallet = yield* TestWallet.onChains({
    accounts: [alice],
    chains: [mainnet.id],
    permitted: false,
    approve: ({ method }) => {
      asked.push(method);
      return person.says;
    },
  }).pipe(Effect.provide(nodes));
  yield* TestWallet.announce(wallet, { name: "Rainbow" });
  document.body.innerHTML = "<ethect-wallet></ethect-wallet>";
  const { pay, runtime, sign } = yield* programs<Files>(
    "ui/guides/sign",
    ["ui/guides/button/wallet.ts", "actions.ts"],
    `import * as Chain from "../../../src/chain/Chain.ts";
     import * as chains from "../../../src/chains.ts";
     const at = (chain, url) =>
       Chain.make({ ...chain, rpc: { http: [url] }, blockTime: "10 millis" });
     export const mainnet = at(chains.mainnet, ${JSON.stringify(one.httpUrl)});
     export const base = at(chains.base, ${JSON.stringify(two.httpUrl)});`,
  );
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  const holds = (chain: typeof base | typeof mainnet) =>
    Call.balance(shop).pipe(Transport.on(chain), Effect.provide(nodes));
  return {
    person,
    /** What the wallet asked the person, since the last look. */
    asked: () => asked.splice(0),
    sign: Effect.promise(() => runtime.runPromise(sign)),
    pay: Effect.promise(() => runtime.runPromise(pay(shop))),
    /** What the shop has on Ethereum and on Base. */
    held: Effect.all([holds(mainnet), holds(base)]),
  };
});

/** What a program says at the end, when the button it waits for is pressed. */
const during = Effect.fnUntraced(function* (program: Effect.Effect<string>, name: string) {
  yield* Effect.forkChild(press(name));
  return yield* program;
});

describe("ui/guides/sign", () => {
  it.live("the list opens first, and the program signs once a wallet is there", () =>
    Effect.gen(function* () {
      const page = yield* visit;
      assert.strictEqual(yield* during(page.sign, "Close"), "Not signed");
      assert.deepStrictEqual(page.asked(), []);

      const signed = yield* during(page.sign, "Rainbow");
      assert.match(signed, /^Signed: 0x[0-9a-f]{130}$/);
      assert.deepStrictEqual(page.asked(), ["eth_requestAccounts", "personal_sign"]);
      assert.strictEqual(yield* page.sign, signed);
      assert.deepStrictEqual(page.asked(), ["personal_sign"]);

      page.person.says = false;
      assert.strictEqual(yield* page.sign, "Not signed");
    }),
  );

  it.live("pays on Base, which it offers to a wallet that does not know it", () =>
    Effect.gen(function* () {
      const page = yield* visit;
      const [onEthereum, onBase] = yield* page.held;
      assert.match(yield* during(page.pay, "Rainbow"), /^Paid: 0x[0-9a-f]{64}$/);
      assert.deepStrictEqual(page.asked(), [
        "eth_requestAccounts",
        "wallet_addEthereumChain",
        "wallet_switchEthereumChain",
        "eth_sendTransaction",
      ]);
      const paid = [onEthereum, onBase + Amount.ether / 1000n];
      assert.deepStrictEqual(yield* page.held, paid);

      page.person.says = false;
      assert.strictEqual(yield* page.pay, "Not paid");
      assert.deepStrictEqual(page.asked(), ["eth_sendTransaction"]);
      assert.deepStrictEqual(yield* page.held, paid);
    }),
  );
});
