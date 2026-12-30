/** What the page does once a program of it is over. No browser and no wallet: none of them runs. */
import { expect, test } from "vite-plus/test";
import { WalletUi } from "@ethect/ui";
import { Run } from "../src/Action.ts";

test("the balance is read again after a payment, and after nothing else", () => {
  const readsAgain = (name: "sign" | "move" | "send" | "ask") =>
    Run.make({ name, choice: 0 }).invalidates;
  expect(readsAgain("send")).toEqual([WalletUi.GetBalance]);
  for (const name of ["sign", "move", "ask"] as const) expect(readsAgain(name)).toEqual([]);
});
