import { Effect, Stream } from "effect";
import { Address, type Call, Connection, type Tx, Wallets } from "@ethect/core";
import { parse, show } from "./amounts.ts";
import { run } from "./ethect.ts";
import { balances, DECIMALS, unwrap, wrap } from "./weth.ts";

const element = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const form = element<HTMLFormElement>("form");
const amount = element<HTMLInputElement>("amount");
const wallets = element("wallets");
const say = (text: string) => void (element("status").textContent = text);

/** What went wrong, for the person in front of the page. */
const inWords = (error: Tx.Failure<never> | Call.Error): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet";
    case "TransportError":
      return "The network does not answer. Try again in a moment";
    default:
      // Until the library has a reason for it: each wallet has its own code, and most these words.
      return /insufficient funds/i.test(error.message)
        ? "Keep some ether to pay for the gas"
        : error.message;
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

// Who is connected: the page shows the wallets, or the form.
run(
  Stream.runForEach(Connection.changes, (state) =>
    Effect.sync(() => {
      const account = state.status === "connected" ? state.accounts[0] : undefined;
      element("account").textContent = account ? Address.checksum(account) : "";
      wallets.hidden = account !== undefined;
      form.hidden = account === undefined;
    }),
  ),
);

run(
  Stream.runForEach(balances, (held) =>
    Effect.sync(() => {
      element("ether").textContent = held === "offline" ? "…" : show(held.ether, DECIMALS, 4);
      element("weth").textContent = held === "offline" ? "…" : show(held.weth, DECIMALS, 4);
      element("network").hidden = held !== "offline";
    }),
  ),
);

form.onsubmit = (event) => {
  event.preventDefault();
  const typed = parse(amount.value, DECIMALS);
  if (typed === undefined) return say(`"${amount.value}" is not an amount of ether`);
  const action = event.submitter?.getAttribute("value") === "unwrap" ? unwrap(typed) : wrap(typed);
  run(
    Effect.gen(function* () {
      const buttons = form.querySelectorAll("button");
      buttons.forEach((button) => (button.disabled = true));
      say("Confirm in your wallet…");
      say(yield* action.pipe(Effect.catch((error) => Effect.succeed(inWords(error)))));
      buttons.forEach((button) => (button.disabled = false));
    }),
  );
};
