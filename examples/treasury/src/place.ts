import { Effect, Stream } from "effect";
import { SafeApp } from "@ethect/core/safe";
import { isFramed } from "./ethect.ts";
import { useStream } from "./hooks.ts";

/** Where the page is open: in Safe{Wallet}, in a tab, or in the frame of another site. */
export type Place = "asking" | "safe" | "tab" | "frame";
const places = Stream.unwrap(SafeApp.SafeApp.use((app) => Effect.succeed(app.changes))).pipe(
  Stream.map((around): Place => (around !== "other" ? around : isFramed ? "frame" : "tab")),
);
export const usePlace = () => useStream(places, isFramed ? "asking" : "tab");
