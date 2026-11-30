import type { Layer } from "effect";
import { todoLayer } from "../internal/todo.ts";
import type * as Connection from "../wallets/Connection.ts";
import type { Signer } from "./service.ts";

/** The wallet the app is connected to, whichever it is at the time. */
export const connected: (options?: {
  readonly onWrongChain?: "switch" | "fail";
}) => Layer.Layer<Signer, never, Connection.Connection> = () => todoLayer("Signer.connected");
