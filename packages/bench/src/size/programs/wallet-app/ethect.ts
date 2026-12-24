// A whole page in React: pick a wallet, follow a balance at each block, wrap ether.
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { connect, follow, initial, type State, wrap } from "../page.ts";

const App = () => {
  const [state, setState] = useState<State>(initial);
  const [said, setSaid] = useState("");
  useEffect(() => follow((part) => setState((last) => ({ ...last, ...part }))), []);
  if (state.connection.status !== "connected") {
    return state.wallets.map((wallet) =>
      h("button", { key: wallet.id, onClick: () => connect(wallet) }, wallet.name),
    );
  }
  return h(
    "main",
    null,
    h("p", null, `${state.balance ?? "…"} wei`),
    h("button", { onClick: () => void wrap(10n ** 16n).then(setSaid) }, "Wrap 0.01 ETH"),
    h("p", null, said),
  );
};

createRoot(document.body).render(h(App));
