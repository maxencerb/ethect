/** A page of HTML with the tag in it. */
import { Layer, ManagedRuntime } from "effect";
import { WalletUi } from "@ethect/ui";
import { ar, fr } from "@ethect/ui/locales";
import { App, start } from "./app.ts";

start(ManagedRuntime.make(WalletUi.element({ locales: [ar, fr] }).pipe(Layer.provideMerge(App))));
