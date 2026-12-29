/** The tag in an app made with React, in strict mode. */
import type {} from "@ethect/ui/react";
import { Layer, ManagedRuntime } from "effect";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { WalletUi } from "@ethect/ui";
import { fr } from "@ethect/ui/locales";
import { App, start } from "./app.ts";

start(ManagedRuntime.make(WalletUi.element({ locales: [fr] }).pipe(Layer.provideMerge(App))));

/** Each button changes one thing around the tag. */
const Shop = () => {
  const [basket, setBasket] = useState(0);
  const [isHere, setHere] = useState(true);
  const [isLast, setLast] = useState(false);
  const [locale, setLocale] = useState("en");
  const title = <h1 key="title">Orchard</h1>;
  const wallet = isHere && (
    <ethect-wallet
      key="wallet"
      locale={locale}
      onconnected={({ detail }) =>
        window.hand.said.push(`${detail.accounts.length} account, ${basket} in the basket`)
      }
    />
  );
  return (
    <>
      <header>{isLast ? [title, wallet] : [wallet, title]}</header>
      <main>
        <button onClick={() => setBasket((basket) => basket + 1)}>Put in the basket</button>
        <button onClick={() => setHere((isHere) => !isHere)}>Show the wallet or not</button>
        <button onClick={() => setLast((isLast) => !isLast)}>Move the wallet</button>
        <button onClick={() => setLocale("fr")}>Français</button>
      </main>
    </>
  );
};

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <Shop />
  </StrictMode>,
);
