import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Form, FormEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { Address, type Tx } from "@ethect/core";
import { WalletButton, WalletButtonEvents, WalletUi } from "@ethect/ui";
import {
  CheckPayment,
  FindPayment,
  ForgetPayment,
  GetBalance,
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

const to = HtmlLocator.label("To");
const amount = HtmlLocator.label("Amount");
/** Enter in a field, or a press of the button: the form of the kit says both so. */
const submitted = FormEvents.Submitted({ fields: {}, entries: [] });
const status = HtmlLocator.role("status");
const alert = HtmlLocator.role("alert");
/** Whose balance the page asks for. */
const askedFor = (page: { readonly queryInfo: ReadonlyArray<{ readonly args: unknown }> }) =>
  page.queryInfo.map(({ args }) => args);

const payment = { from: alice, to: bob, amount: 12_500_000n };
const pending: Tx.Pending = {
  _tag: "Transactions",
  hashes: [`0x${"ab".repeat(32)}`],
  from: alice,
  chainId: 1,
};

/** What the wallet button says once a wallet is connected. */
const accountsAre = (...accounts: [Address.Address, ...Array<Address.Address>]) =>
  WalletButtonEvents.Connected({ wallet: "plain", accounts, chainId: 1 });

/** The page of Alice, who has 100 USDC, and what the last visit left. */
const pageAfter = (found: typeof PayMessage.Type) =>
  Effect.gen(function* () {
    const page = yield* HtmlScene.make(PayNoDeps, {});
    return page
      .resolve(FindPayment, found)
      .childEmit(WalletButton, accountsAre(alice))
      .loaded("balance", 100_000_000n);
  });
const connected = pageAfter(PayMessage.FoundNoPayment());

describe("pay", () => {
  it.effect("asks nobody who they pay until a wallet is connected, nor once it is gone", () =>
    Effect.gen(function* () {
      const page = yield* HtmlScene.make(PayNoDeps, {});
      page
        .resolve(FindPayment, PayMessage.FoundNoPayment())
        .expect(Locator.text("Connect a wallet to pay somebody."))
        .toExist()
        .childEmit(WalletButton, accountsAre(alice))
        .expect(to)
        .toExist()
        .keepPending("balance")
        .childEmit(WalletButton, WalletButtonEvents.Disconnected())
        .expect(to)
        .toBeAbsent();
      assert.deepStrictEqual(askedFor(page), [undefined]);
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
        .toHaveText("")
        .resolve(SignPayment, PayMessage.SucceededSign({ payment, pending }))
        .expectExact(SettlePayment.make({ payment, pending }))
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

  it.effect("goes on with the payment that the last visit left", () =>
    Effect.gen(function* () {
      const page = yield* HtmlScene.make(PayNoDeps, {});
      page
        .resolve(FindPayment, PayMessage.SucceededSign({ payment, pending }))
        .expectExact(SettlePayment.make({ payment, pending }))
        .expect(status)
        .toHaveText("Sent. Waiting for its block…")
        .resolve(SettlePayment, PayMessage.SucceededSettle())
        .expect(status)
        .toHaveText("Paid 12.5 USDC to 0x7099…79C8");
    }),
  );

  it.effect("takes no other payment while one is lost, until the person has looked", () =>
    Effect.gen(function* () {
      const page = yield* pageAfter(PayMessage.LostPayment({ reason: "Look at your wallet" }));
      page
        .type(to, bob)
        .type(amount, "12.50")
        .childEmit(Form, submitted)
        .expectNone()
        .expect(status)
        .toHaveText("Look at your wallet")
        .click(HtmlLocator.role("button", { name: "I have looked" }))
        .resolve(ForgetPayment, PayMessage.FoundNoPayment())
        .expect(status)
        .toHaveText("")
        .childEmit(Form, submitted)
        .expectExact(CheckPayment.make(payment))
        .resolve(CheckPayment, PayMessage.FailedPayment({ reason: "USDC refused the payment" }));
    }),
  );

  it("reads what is left once a payment is over: the USDC, and the ether of the fee", () => {
    const { invalidates } = SettlePayment.make({ payment, pending });
    assert.deepStrictEqual(invalidates, [GetBalance, WalletUi.GetBalance]);
  });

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

  it.effect("keeps the last balance while the network does not answer, and says so", () =>
    Effect.gen(function* () {
      const page = yield* connected;
      page
        .expect(alert)
        .toHaveText("")
        .loadFailed("balance", "The network does not answer")
        .expect(alert)
        .toHaveText("The network does not answer")
        .expect(Locator.text("100 USDC"))
        .toExist()
        .loaded("balance", 90_000_000n)
        .expect(alert)
        .toHaveText("");
    }),
  );

  it.effect("shows no balance of one account under the address of another", () =>
    Effect.gen(function* () {
      const page = yield* connected;
      page
        .expect(Locator.text("100 USDC"))
        .toExist()
        // The wallet shares one more account, and Alice is still the active one.
        .childEmit(WalletButton, accountsAre(alice, carol))
        .expect(Locator.text("100 USDC"))
        .toExist()
        .childEmit(WalletButton, accountsAre(carol, alice))
        .expect(Locator.text("100 USDC"))
        .toBeAbsent()
        .keepPending("balance");
      assert.deepStrictEqual(askedFor(page), [{ account: carol }]);
    }),
  );
});
