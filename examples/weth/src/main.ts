import { Effect, Result, Stream } from "effect";
import {
  Address,
  Amount,
  type Call,
  Connection,
  type Transport,
  type Tx,
  Wallets,
} from "@ethect/core";
import { run } from "./ethect.ts";
import { DECIMALS, holdings, unwrap, wrap } from "./weth.ts";

const element = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const form = element<HTMLFormElement>("form");
const fields = element<HTMLFieldSetElement>("fields");
const amount = element<HTMLInputElement>("amount");
const wallets = element("wallets");
const say = (text: string) => void (element("status").textContent = text);

/** Four digits after the point, or the first four of a small amount. Never rounded up. */
const short = new Intl.NumberFormat("en", {
  maximumFractionDigits: 4,
  maximumSignificantDigits: 4,
  roundingPriority: "morePrecision",
  roundingMode: "trunc",
});
const show = (wei: bigint) => short.format(Amount.format(wei, DECIMALS));

/** What went wrong, for the person in front of the page. */
const inWords = (error: Tx.Failure<never, Transport.UnknownChain> | Call.Error): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet";
    case "TxDropped":
      // Until the library tells a transaction that was sped up from one that is gone.
      return error.replacedBy === undefined
        ? "The network does not know this transaction. Look at your wallet's activity"
        : "You replaced the transaction in your wallet";
    case "TransportError":
      return "The network does not answer. Try again in a moment";
    case "SignerError":
      // Until the library has a reason for it: most wallets say these words.
      return /insufficient funds/i.test(error.message)
        ? "Keep some ether to pay for the gas"
        : `${error.message}. Look at your wallet's activity before you try again`;
    default:
      return error.message;
  }
};

// The wallets of the browser, one button each. A click connects.
run(
  Stream.runForEach(Wallets.changes, (found) =>
    Effect.sync(() => {
      const buttons = found.map((wallet) => {
        const button = document.createElement("button");
        button.textContent = wallet.name;
        if (wallet.icon) button.prepend(Object.assign(new Image(), { src: wallet.icon, alt: "" }));
        button.onclick = () => run(connect(wallet));
        return button;
      });
      wallets.replaceChildren(...buttons);
    }),
  ),
);

const connect = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.map(() => ""),
    Effect.catch((error) => Effect.succeed(inWords(error))),
    Effect.map(say),
  );

// Who is connected, and what they hold: the page shows the wallets, or the form.
run(
  Stream.runForEach(holdings, ({ account, held, isOffline }) =>
    Effect.sync(() => {
      element("account").textContent = account ? Address.checksum(account) : "";
      wallets.hidden = account !== undefined;
      form.hidden = account === undefined;
      element("ether").textContent = held ? show(held.ether) : "…";
      element("weth").textContent = held ? show(held.weth) : "…";
      element("network").hidden = !isOffline;
    }),
  ),
);

/** Does what a button says, once: the buttons and the amount wait until it is over. */
const start = (action: typeof wrap) => {
  const typed = Result.getOrElse(Amount.parseResult(amount.value, DECIMALS), () => 0n);
  if (typed === 0n) return say(`"${amount.value}" is not an amount of ether`);
  fields.disabled = true;
  say("Checking…");
  run(
    action(typed, say).pipe(
      Effect.catch((error) => Effect.succeed(inWords(error))),
      Effect.map((text) => {
        say(text);
        fields.disabled = false;
      }),
    ),
  );
};
element("wrap").onclick = () => start(wrap);
element("unwrap").onclick = () => start(unwrap);

// The Enter key does not say which of the two.
form.onsubmit = (event) => {
  event.preventDefault();
  say("Press Wrap or Unwrap");
};
