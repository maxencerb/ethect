/** An app made with React, with a list of wallets of its own: the one of the guide. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { start } from "./app.ts";
import { runtime } from "./own/runtime.ts";
import { SignIn } from "./own/SignIn.tsx";

start(runtime);
createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <SignIn />
  </StrictMode>,
);
