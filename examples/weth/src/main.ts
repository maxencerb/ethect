import { Effect, Result, Stream } from "effect";
import { Amount, type Call, type Transport, type Tx } from "@ethect/core";
import { run } from "./ethect.ts";
import { DECIMALS, holdings, unwrap, wrap } from "./weth.ts";

const element = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const form = element<HTMLFormElement>("form");
const fields = element<HTMLFieldSetElement>("fields");
const amount = element<HTMLInputElement>("amount");
const say = (text: string) => void (element("status").textContent = text);

/** Thousands with commas. `Amount.format` cuts the digits, and it is never rounded up. */
const short = new Intl.NumberFormat("en", { maximumFractionDigits: 20 });
const show = (wei: bigint) => short.format(Amount.format(wei, DECIMALS, { digits: 4 }));

/** What went wrong, for the person in front of the page. */
const inWords = (error: Tx.Failure<never, Transport.UnknownChain> | Call.Error): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet";
    case "TxDropped":
      return "You replaced the transaction in your wallet";
    case "TxLost":
      return "Nobody can tell what became of the transaction. Look at your wallet's activity";
    case "TransportError":
      return "The network does not answer. Try again in a moment";
    case "SignerError":
      return error.reason._tag === "InsufficientFunds"
        ? "Keep some ether to pay for the gas"
        : error.message;
    default:
      return error.message;
  }
};

// What the connected account holds. The form is there for as long as somebody is connected.
run(
  Stream.runForEach(holdings, ({ account, held, isOffline }) =>
    Effect.sync(() => {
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
  say("One moment…");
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
