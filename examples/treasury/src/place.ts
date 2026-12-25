import { Stream } from "effect";
import { SafeApp } from "@ethect/core/safe";
import { isFramed } from "./ethect.ts";
import { useStream } from "./hooks.ts";

/** Where the page is open: in Safe{Wallet}, in a tab, or in the frame of another site. */
export type Place = "Asking" | "Safe" | "Tab" | "Frame";
const places = Stream.unwrap(SafeApp.SafeApp.useSync((app) => app.changes)).pipe(
  Stream.map(({ _tag }): Place => (_tag !== "Outside" ? _tag : isFramed ? "Frame" : "Tab")),
);
export const usePlace = () => useStream(places, isFramed ? "Asking" : "Tab");
