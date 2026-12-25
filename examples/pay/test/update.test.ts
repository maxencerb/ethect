import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Form, FormEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { Address, type Tx } from "@ethect/core";
import {
  CheckPayment,
  Connect,
  PayMessage,
  PayNoDeps,
  SettlePayment,
  SignPayment,
} from "../src/Pay.ts";

// What the page does with each thing that happens. No browser, no chain, no wallet: a command waits
// until the test says how it ended, and one that is not named fails the test.
const alice = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const bob = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const carol = Address.makeUnsafe("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");

const button = (name: string) => HtmlLocator.role("button", { name });
const to = HtmlLocator.label("To");
const amount = HtmlLocator.label("Amount");
/** The key of the subscription that follows an account. */
const balanceOf = (account: Address.Address) => `balance:${JSON.stringify(account)}`;
/** Enter in a field, or a press of the button: the form of the kit says both so. */
const submitted = FormEvents.Submitted({ fields: {}, entries: [] });
const status = HtmlLocator.role("status");

const payment = { from: alice, to: bob, amount: 12_500_000n };
const pending: Tx.Pending = {
  _tag: "Transactions",
  hashes: [`0x${"ab".repeat(32)}`],
  from: alice,
  chainId: 1,
};

/** The page of Alice, who has 100 USDC. */
const connected = Effect.gen(function* () {
  const page = yield* HtmlScene.make(PayNoDeps, {});
  return page
    .subscription("account", PayMessage.ChangedAccount({ account: alice }))
    .subscription(balanceOf(alice), PayMessage.ReadBalance({ balance: 100_000_000n }));
});

describe("pay", () => {
  it.effect("asks the wallet that was clicked, and says why it does not connect", () =>
    Effect.gen(function* () {
      const page = yield* HtmlScene.make(PayNoDeps, {});
      page
        .expect(Locator.text("This browser has no wallet yet"))
        .toExist()
        .subscription(
          "wallets",
          PayMessage.FoundWallets({
            wallets: [
              { id: "one", name: "One" },
              { id: "two", name: "Two" },
            ],
          }),
        )
        .click(button("Two"))
        .expectExact(Connect.make({ id: "two" }))
        .resolve(Connect, PayMessage.FailedConnect({ reason: "You refused" }))
        .expect(HtmlLocator.role("alert"))
        .toHaveText("You refused")
        // Another try takes the words away.
        .click(button("Two"))
        .expect(HtmlLocator.role("alert"))
        .toHaveText("")
        .resolve(Connect, PayMessage.SucceededConnect())
        .resolve(HtmlCommand.Focus, { found: true });
    }),
  );

  it.effect("checks, signs, then waits, and takes no second payment meanwhile", () =>
    Effect.gen(function* () {
      const page = yield* connected;
      page
        .type(to, bob)
        .type(amount, "12.50")
        .childEmit(Form, submitted)
        .expectExact(CheckPayment.make(payment))
        .keepPending(CheckPayment)
        .childEmit(Form, submitted) // Enter, once more
        .expectExact(CheckPayment)
        .resolve(CheckPayment, PayMessage.SucceededCheck({ payment }))
        .expectExact(SignPayment.make(payment))
        .expect(status)
        .toHaveText("Confirm in your wallet…")
        .resolve(SignPayment, PayMessage.SucceededSign({ pending }))
        .expectExact(SettlePayment.make({ pending }))
        .keepPending(SettlePayment)
        .childEmit(Form, submitted)
        .expectExact(SettlePayment)
        .resolve(SettlePayment, PayMessage.SucceededSettle())
        .expect(status)
        .toHaveText("Paid 12.5 USDC to 0x7099…79C8")
        .expect(amount)
        .toHaveValue("");
    }),
  );

  it.effect("asks the wallet for nothing when the check fails, and keeps what was typed", () =>
    Effect.gen(function* () {
      const page = yield* connected;
      page
        .type(to, bob)
        .type(amount, "12.50")
        .childEmit(Form, submitted)
        .resolve(CheckPayment, PayMessage.FailedPayment({ reason: "USDC refused the payment" }))
        .expectNone()
        .expect(status)
        .toHaveText("USDC refused the payment")
        .expect(amount)
        .toHaveValue("12.50")
        .childEmit(Form, submitted)
        .expectExact(CheckPayment.make(payment))
        .resolve(CheckPayment, PayMessage.FailedPayment({ reason: "USDC refused the payment" }));
    }),
  );

  it.effect("sends nothing that is no address, no amount, or more than there is", () =>
    Effect.gen(function* () {
      const page = yield* connected;
      const refuses = (typed: { to: string; amount: string }, words: string) =>
        page
          .type(to, typed.to)
          .type(amount, typed.amount)
          .childEmit(Form, submitted)
          .expectNone()
          .expect(Locator.text(words))
          .toExist();

      refuses({ to: "", amount: "1" }, "Who do you pay?");
      const mistyped = "0x70997970C51812dc3A010C7d01b50e0d17dc79c8"; // by one capital letter
      refuses({ to: mistyped, amount: "1" }, "This is not an address. Copy it again");
      for (const typed of ["0", "-1", "1,5", "1e3", "0.0000001"])
        refuses({ to: bob, amount: typed }, "Write an amount such as 12.50");
      refuses({ to: bob, amount: "100.000001" }, "You have 100 USDC");
    }),
  );

  it.effect("shows no balance of one account under the address of another", () =>
    Effect.gen(function* () {
      const page = yield* connected;
      page
        .expect(Locator.text("100 USDC"))
        .toExist()
        .subscription("account", PayMessage.ChangedAccount({ account: carol }))
        .expect(Locator.text("0x3C44…93BC"))
        .toExist()
        .expect(Locator.text("100 USDC"))
        .toBeAbsent();
      assert.deepStrictEqual(page.subscriptions, ["wallets", "account", balanceOf(carol)]);
    }),
  );
});
