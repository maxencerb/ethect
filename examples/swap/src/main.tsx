import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./style.css";

// With the local chain comes a wallet, so that the app can be used with none installed.
if (import.meta.env.VITE_LOCAL) await import("../dev/wallet.ts");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
