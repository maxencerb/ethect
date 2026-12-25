import { assert } from "@effect/vitest";
import { Effect, Schedule } from "effect";
import type { ComponentType } from "react";
import {
  Address,
  type Call,
  type Eip1193,
  Erc20,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode, TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { setup } from "../tx/kit.ts";
import { browser } from "./browser.ts";
import { asked, eventually } from "./ethect.ts";

// The files of `guides/send-errors`, taken from the page and rendered by React with the picker of
// `guides/wallet-selection`, over a wallet of the test and its anvil.

type Next =
  | { readonly _tag: "Done" }
  | { readonly _tag: "Send" | "Look"; readonly say: string }
  | { readonly _tag: "Wait"; readonly say: string; readonly pending: Tx.Pending };

interface Guide {
  readonly Checkout: ComponentType;
  readonly failed: (error: Tx.Failure<unknown>) => Next;
  readonly cost: (
    call: Call.Call<unknown, unknown>,
    me: Address.Address,
  ) => Effect.Effect<
    { readonly fee: bigint; readonly enough: boolean },
    Tx.Failure<unknown>,
    Transport.Transport
  >;
  readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
}

const SHOP = Address.makeUnsafe(`0x${"5b".repeat(20)}`);
const PRICE = 40n;

type Sends = (send: () => Promise<unknown>) => Promise<unknown>;

/** A visit to the page, connected to a wallet that sends as `sends` says. */
const visit = ({
  sends,
  price = PRICE,
  patience = "2 minutes",
  contract,
  ...options
}: Omit<TestWallet.Options, "accounts"> & {
  readonly sends?: Sends;
  readonly price?: bigint;
  /** The time limit of the page: a test does not wait two minutes for a wallet. */
  readonly patience?: string;
  readonly contract?: Address.Address;
} = {}) =>
  Effect.gen(function* () {
    const { alice, token } = yield* setup;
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

    // the node of the page, that a test takes away
    let isUp = true;
    const before = globalThis.fetch;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        globalThis.fetch = (...args) =>
          isUp ? before(...args) : Promise.reject(new TypeError("fetch failed"));
      }),
      () => Effect.sync(() => void (globalThis.fetch = before)),
    );
    const guide = yield* programs<Guide>(
      "guides/send-errors",
      [
        "guides/wallet-selection/app.ts",
        "guides/wallet-selection/wallet.ts",
        "guides/wallet-selection/ethect.tsx",
        "guides/wallet-selection/Account.tsx",
        "guides/wallet-selection/WalletPicker.tsx",
        "next.ts",
        "words.ts",
        "failed.ts",
        "pay.ts",
        "PayButton.tsx",
        "Checkout.tsx",
        "cost.ts",
      ],
      `import * as Chain from "../../../src/chain/Chain.ts";
       import { anvil } from "../../../src/chains.ts";
       export const mainnet = Chain.make({ ...anvil, name: "Ethereum", blockTime: "10 millis", rpc: { http: [${JSON.stringify(httpUrl)}] } });`,
      {},
      (code) =>
        code
          .replace(/0xA0b8\w{36}/, contract ?? token)
          .replace("0x…", SHOP)
          .replace("40_000_000n", `${price}n`)
          .replace("2 minutes", patience),
    );
    yield* Effect.addFinalizer(() => guide.runtime.disposeEffect);
    yield* page.render(<guide.Checkout />);
    yield* page.click("Test wallet");
    yield* page.shows(Address.checksum(alice));
    return {
      ...guide,
      alice,
      token,
      page,
      up: (now: boolean) => Effect.sync(() => void (isUp = now)),
      paid: Erc20(token).balanceOf(SHOP),
      /** How many times the wallet was asked for the payment. */
      prompts: Effect.map(
        asked(wallet),
        (methods) => methods.filter((method) => method === "eth_sendTransaction").length,
      ),
    };
  });

const refuses =
  (code: number, message: string): Sends =>
  () =>
    Promise.reject({ code, message });

anvil("guides/send-errors", (it) => {
  // One after the other: a file runs one page at a time.
  it.effect("each end on the page, what each failure gives, and the cost before the click", () =>
    Effect.gen(function* () {
      yield* done;
      yield* refused;
      yield* waits;
      yield* looks;
      yield* reverts;
      yield* ends;
      yield* costs;
    }),
  );

  const done = Effect.gen(function* () {
    const { page, paid } = yield* visit();
    yield* page.click("Pay");
    yield* page.shows("Paid");
    assert.strictEqual(yield* paid, PRICE);
  }).pipe(Effect.scoped);

  const refused = Effect.gen(function* () {
    for (const [sends, say] of [
      [refuses(4001, "User rejected the request."), ""],
      [
        refuses(-32603, "insufficient funds for gas * price + value: balance 0"),
        "You do not have enough ETH for the network fee",
      ],
      [
        refuses(-32002, "Request of type 'eth_sendTransaction' already pending for origin"),
        "Your wallet has a request open. Answer it there first",
      ],
    ] as const) {
      yield* Effect.gen(function* () {
        let answered = 0;
        const { alice, page, paid } = yield* visit({
          sends: (send) => sends(send).finally(() => answered++),
        });
        const nonce = yield* Eth.getTransactionCount(alice, "pending");
        yield* page.click("Pay");
        yield* eventually(() => answered === 1);
        yield* page.shows(`${say}Pay`); // the sentence, and the button that sends
        assert.strictEqual(yield* paid, 0n);
        assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), nonce);
      }).pipe(Effect.scoped);
    }
    // no contract at that address: the wallet is not asked
    yield* Effect.gen(function* () {
      const { page, prompts } = yield* visit({
        contract: Address.makeUnsafe(`0x${"9b".repeat(20)}`),
      });
      yield* page.click("Pay");
      yield* page.shows("Something went wrong on our side. Nothing was sent");
      assert.strictEqual(yield* prompts, 0);
    }).pipe(Effect.scoped);
  });

  /** The node goes away once the wallet has sent, and comes back. */
  const waits = Effect.gen(function* () {
    let cut: Effect.Effect<void> = Effect.void;
    const { page, paid, prompts, up } = yield* visit({
      sends: async (send) => {
        const hash = await send();
        Effect.runSync(cut);
        return hash;
      },
    });
    cut = up(false);
    yield* page.click("Pay");
    yield* page.shows("This is on its way");
    yield* page.click("Check again");
    yield* page.shows("We could not reach the network");
    yield* up(true);
    yield* page.click("Check again");
    yield* page.shows("Paid");
    assert.strictEqual(yield* paid, PRICE);
    assert.strictEqual(yield* prompts, 1);
  }).pipe(Effect.scoped);

  const LOOK = "Look at the activity of your wallet: this may be paid";
  const looks = Effect.gen(function* () {
    // it never answers
    yield* Effect.gen(function* () {
      const { page, prompts } = yield* visit({
        silent: ["eth_sendTransaction"],
        patience: "300 millis",
      });
      yield* page.click("Pay");
      yield* page.shows(LOOK);
      yield* page.click("It is not there");
      yield* page.click("Pay");
      yield* page.shows(LOOK);
      assert.strictEqual(yield* prompts, 2);
    }).pipe(Effect.scoped);
    // it sends, and says that something went wrong
    yield* Effect.gen(function* () {
      const { page, paid } = yield* visit({
        sends: async (send) => {
          await send();
          throw { code: -32603, message: "Internal JSON-RPC error." };
        },
      });
      yield* page.click("Pay");
      yield* page.shows(LOOK);
      yield* Effect.repeat(paid, {
        until: (held) => held === PRICE,
        schedule: Schedule.spaced("10 millis"),
      });
    }).pipe(Effect.scoped);
  });

  /** More than the account has: the node of the wallet mines it, and it reverts. */
  const reverts = Effect.gen(function* () {
    const { page, paid } = yield* visit({ price: 5000n });
    yield* page.click("Pay");
    yield* page.shows("You can try again");
    assert.strictEqual(yield* paid, 0n);
  }).pipe(Effect.scoped);

  /** It looks or waits when something may have been sent, and only then. */
  const ends = Effect.gen(function* () {
    const { failed } = yield* visit();
    const cause = new Signer.Error({ reason: { _tag: "Unknown" }, message: "No" });
    const pending = { _tag: "Transactions", hashes: [], from: SHOP, chainId: 1 } as never;
    const lost = (_tag: "Unanswered" | "TimedOut" | "UnknownBatch", has: boolean) =>
      failed(new Tx.Lost({ reason: { _tag }, receipts: [], ...(has && { pending }) }))._tag;
    assert.deepStrictEqual(
      [lost("Unanswered", true), lost("TimedOut", true), lost("UnknownBatch", true)],
      ["Wait", "Wait", "Look"],
    );
    assert.deepStrictEqual(
      [lost("Unanswered", false), lost("TimedOut", false), lost("UnknownBatch", false)],
      ["Look", "Look", "Look"],
    );
    const partial = new Tx.Partial({ sent: pending, receipts: [], failedAt: 1, cause });
    assert.strictEqual(failed(partial)._tag, "Look");
    assert.strictEqual(failed(cause)._tag, "Send");
    const unreachable = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "",
    });
    assert.strictEqual(failed(unreachable)._tag, "Send");
  }).pipe(Effect.scoped);

  const costs = Effect.gen(function* () {
    const { alice, cost } = yield* visit();
    const poor = Address.makeUnsafe(`0x${"4d".repeat(20)}`);
    const call = { to: SHOP, value: 0n };
    const rich = yield* cost(call, alice);
    assert.isTrue(rich.fee > 0n && rich.enough);
    assert.isFalse((yield* cost(call, poor)).enough);
    const all = { to: SHOP, value: 10_000n * 10n ** 18n };
    assert.isFalse((yield* cost(all, alice)).enough);
  }).pipe(Effect.scoped);
});
