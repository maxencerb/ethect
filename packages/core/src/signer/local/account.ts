import { Layer } from "effect";
import { Signer } from "../service.ts";
import type { Account } from "../Signer.ts";
import { service } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";

// Declared in the file of their module, `Signer`.
export type { Account, Unsigned } from "../Signer.ts";

/** An account that signs transactions, messages and typed data itself. */
export const make = (account: Account, options?: LocalOptions): Layer.Layer<Signer> =>
  Layer.succeed(Signer)(service(account, options));
