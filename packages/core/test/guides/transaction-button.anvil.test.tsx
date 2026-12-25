import { assert } from "@effect/vitest";
import { Effect } from "effect";
import type { ComponentType } from "react";
import { Address, Erc4626 } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import { CAP } from "../tx/kit.ts";
import { dapp, type Options, slowly } from "./dapp.ts";
import { eventually } from "./ethect.ts";

// The files of `guides/transaction-button`, taken from the page and rendered by React with the picker
// of `guides/wallet-selection`, over a wallet of the test and the vault of the fixtures.

interface State {
  readonly rows: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly at: number;
}

interface Guide {
  readonly Page: ComponentType;
  readonly keyOf: (deposit: object, state: State) => string;
}

const FILES = [
  "deposit.ts",
  "app.ts",
  "state.ts",
  "next.ts",
  "use-steps.tsx",
  "Steps.tsx",
  "DepositButton.tsx",
  "Page.tsx",
];

const open = Effect.fnUntraced(function* ({
  amount = 40n,
  patience = "2 minutes",
  contract,
  ...options
}: Options & {
  readonly amount?: bigint;
  readonly patience?: string;
  readonly contract?: Address.Address;
} = {}) {
  const app = yield* dapp(options);
  const { alice, page, token, vault } = app;
  const load = app.visit<Guide>("guides/transaction-button", FILES, (code) =>
    code
      .replace(/0xA0b8\w{36}/, contract ?? token)
      .replace(/0xBEEF\w{36}/, vault)
      .replace("AllCapsReached()", "ERC4626ExceededMaxDeposit(address a, uint256 b, uint256 c)")
      .replace("100_000_000n", `${amount}n`)
      .replace("2 minutes", patience),
  );
  const show = Effect.gen(function* () {
    const { Page } = yield* load;
    yield* page.render(<Page />);
  });
  /** The steps of the page, as it shows them. */
  const rows = () => [...page.document.querySelectorAll("li")].map((row) => row.textContent);
  return {
    ...app,
    load,
    shares: Erc4626(vault).balanceOf(alice),
    /** Waits for the page to show these steps, and to be free for a click. */
    steps: (...expected: ReadonlyArray<string>) =>
      eventually(
        () => rows().join("|") === expected.join("|") && !page.text().includes("Follow it"),
      ).pipe(
        Effect.timeoutOrElse({
          duration: "8 seconds",
          orElse: () => Effect.die(new Error(`${rows().join("|")}, in "${page.text()}"`)),
        }),
      ),
    first: Effect.gen(function* () {
      yield* show;
      yield* page.click("Test wallet");
      yield* page.shows(Address.checksum(alice));
    }),
    /** The page again, once the one before is gone. The wallet is still connected. */
    reload: Effect.gen(function* () {
      yield* page.leave;
      yield* show;
      yield* page.shows(Address.checksum(alice));
    }),
  };
});

const BOTH = "approve + deposit";
const LOOK = "Refuse what your wallet still shows";

const batches = Effect.gen(function* () {
  const { first, page, prompts, shares, steps } = yield* open({ atomic: "supported" });
  yield* first;
  yield* steps(BOTH);
  yield* page.click(BOTH);
  yield* page.click(BOTH);
  yield* steps(`${BOTH}: done`);
  assert.deepStrictEqual([yield* prompts, yield* shares], [1, 40n]);
  yield* page.click("New deposit");
  yield* steps(BOTH);
  yield* page.click(BOTH);
  yield* steps(`${BOTH}: done`);
  assert.deepStrictEqual([yield* prompts, yield* shares], [2, 80n]);
}).pipe(Effect.scoped);

const oneByOne = Effect.gen(function* () {
  const { first, load, page, prompts, reload, shares, steps } = yield* open({ atomic: "none" });
  yield* Effect.gen(function* () {
    yield* first;
    yield* steps("approve", "deposit");
    yield* page.click("approve");
    yield* steps("approve: done", "deposit");
    assert.deepStrictEqual([yield* prompts, yield* shares], [1, 0n]);
  }).pipe(Effect.scoped);

  // what was made before a reload is done at once
  yield* Effect.gen(function* () {
    yield* reload;
    yield* steps("approve", "deposit");
    yield* page.click("approve");
    yield* steps("approve: done", "deposit");
    assert.strictEqual(yield* prompts, 1);
    yield* page.click("deposit");
    yield* steps("approve: done", "deposit: done");
    assert.deepStrictEqual([yield* prompts, yield* shares], [2, 40n]);
  }).pipe(Effect.scoped);

  // a deposit has one key, whether the wallet batches on this visit or not
  const { keyOf } = yield* load;
  const deposit = { id: "a", amount: 1n, me: "0x" };
  const alone = keyOf(deposit, { rows: [["approve"], ["deposit"]], at: 1 });
  assert.strictEqual(keyOf(deposit, { rows: [["approve", "deposit"]], at: 0 }), alone);
  assert.notStrictEqual(keyOf(deposit, { rows: [["approve"], ["deposit"]], at: 0 }), alone);
}).pipe(Effect.scoped);

/** They say no, to a step and to the upgrade that a batch needs. */
const refusals = Effect.gen(function* () {
  yield* Effect.gen(function* () {
    let says = false;
    let asked = 0;
    const { first, page, shares, steps } = yield* open({
      atomic: "none",
      approve: ({ method }) => method !== "eth_sendTransaction" || (asked++, says),
    });
    yield* first;
    yield* steps("approve", "deposit");
    yield* page.click("approve");
    yield* eventually(() => asked === 1);
    yield* steps("approve", "deposit");
    says = true;
    yield* page.click("approve");
    yield* steps("approve: done", "deposit");
    assert.strictEqual(yield* shares, 0n);
  }).pipe(Effect.scoped);

  yield* Effect.gen(function* () {
    const { first, page, shares, steps } = yield* open({
      atomic: "ready",
      approve: ({ method }) => method !== "upgrade",
    });
    yield* first;
    yield* steps(BOTH);
    yield* page.click(BOTH);
    yield* steps("approve", "deposit");
    yield* page.click("approve");
    yield* steps("approve: done", "deposit");
    yield* page.click("deposit");
    yield* steps("approve: done", "deposit: done");
    assert.strictEqual(yield* shares, 40n);
  }).pipe(Effect.scoped);
});

/** The page is reloaded while the wallet asks for the batch, and they say yes after. */
const reloaded = Effect.gen(function* () {
  const person = yield* slowly;
  const { first, page, prompts, reload, shares, steps } = yield* open({
    atomic: "supported",
    approve: person.approve,
  });
  yield* Effect.gen(function* () {
    yield* first;
    yield* steps(BOTH);
    yield* page.click(BOTH);
    yield* person.asked;
  }).pipe(Effect.scoped);
  yield* reload;
  yield* steps(BOTH);
  yield* page.click(BOTH);
  yield* page.shows(LOOK);
  assert.deepStrictEqual([yield* prompts, yield* shares], [1, 0n]);
  yield* person.say(true);
  yield* Effect.repeat(shares, { until: (held) => held === 40n });
  yield* page.click(BOTH); // the wallet knows its id now
  yield* steps(`${BOTH}: done`);
  assert.deepStrictEqual([yield* prompts, yield* shares], [1, 40n]);
}).pipe(Effect.scoped);

/** Nobody answers in the wallet: they look, and say that it is not there. */
const silent = Effect.gen(function* () {
  const { first, page, prompts, steps } = yield* open({
    atomic: "none",
    silent: ["eth_sendTransaction"],
    patience: "300 millis",
  });
  yield* first;
  yield* steps("approve", "deposit");
  yield* page.click("approve");
  yield* page.shows(LOOK);
  // a click then asks nobody: a few looks at what must not happen
  yield* page.click("approve");
  yield* Effect.sleep("50 millis");
  yield* page.shows(LOOK);
  assert.strictEqual(yield* prompts, 1);
  yield* page.click("It is not there");
  yield* eventually(() => !page.text().includes(LOOK));
  yield* page.click("approve");
  yield* page.shows(LOOK);
  assert.strictEqual(yield* prompts, 2);
}).pipe(Effect.scoped);

/** The vault refuses the amount, and there is no token at the address. */
const refused = Effect.gen(function* () {
  yield* Effect.gen(function* () {
    const { first, page, shares, steps } = yield* open({ atomic: "supported", amount: CAP + 1n });
    yield* first;
    yield* steps(BOTH);
    yield* page.click(BOTH);
    yield* page.shows("ERC4626ExceededMaxDeposit");
    yield* steps(BOTH);
    assert.strictEqual(yield* shares, 0n);
  }).pipe(Effect.scoped);

  yield* Effect.gen(function* () {
    const { first, page, prompts } = yield* open({
      contract: Address.makeUnsafe(`0x${"9b".repeat(20)}`),
    });
    yield* first;
    yield* page.shows("There is no contract at");
    const button = [...page.document.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Deposit",
    );
    assert.isTrue(button?.disabled);
    assert.strictEqual(yield* prompts, 0);
  }).pipe(Effect.scoped);
});

/** Another account of the wallet has steps of its own, for the same deposit. */
const accounts = Effect.gen(function* () {
  const { bob, first, page, steps, wallet } = yield* open({ atomic: "none" });
  yield* first;
  yield* steps("approve", "deposit");
  yield* page.click("approve");
  yield* steps("approve: done", "deposit");
  yield* wallet.setAccounts([bob]);
  yield* page.shows(Address.checksum(bob));
  yield* steps("approve", "deposit");
}).pipe(Effect.scoped);

anvil("guides/transaction-button", (it) => {
  // One after the other: a file runs one page at a time.
  it.effect("each wallet, each answer, each reload: one deposit", () =>
    Effect.gen(function* () {
      yield* batches;
      yield* oneByOne;
      yield* refusals;
      yield* reloaded;
      yield* silent;
      yield* refused;
      yield* accounts;
    }),
  );
});
