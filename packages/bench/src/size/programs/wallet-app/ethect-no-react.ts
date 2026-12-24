// The page of `ethect.ts`, written on the DOM.
import { connect, follow, initial, type State, wrap } from "../page.ts";

const button = (label: string, onclick: () => void) =>
  Object.assign(document.createElement("button"), { textContent: label, onclick });

let state: State = initial;
const said = document.createElement("p");
const render = () => {
  if (state.connection.status !== "connected") {
    document.body.replaceChildren(
      ...state.wallets.map((wallet) => button(wallet.name, () => connect(wallet))),
    );
    return;
  }
  document.body.replaceChildren(
    `${state.balance ?? "…"} wei`,
    button("Wrap 0.01 ETH", () => {
      void wrap(10n ** 16n).then((text) => (said.textContent = text));
    }),
    said,
  );
};

follow((part) => {
  state = { ...state, ...part };
  render();
});
