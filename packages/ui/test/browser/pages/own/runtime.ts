import { Layer, ManagedRuntime } from "effect";
import { Headless } from "@ethect/ui";
import { App, type start } from "../app.ts";

/** The app of the tests, in place of the one that the guide makes. */
export const runtime: Parameters<typeof start>[0] = ManagedRuntime.make(
  Headless.layer().pipe(Layer.provideMerge(App)),
);
