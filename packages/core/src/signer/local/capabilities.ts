import type { Effect } from "effect";
import { todo } from "../../internal/todo.ts";
import type * as Address from "../../primitives/Address.ts";
import type { SignerError } from "../errors.ts";
import type { Capabilities, Signer } from "../service.ts";

/** What the signer can do for an account on a chain. Default: its first account. */
export const capabilities: (options?: {
  readonly from?: Address.Address;
  readonly chainId?: number;
}) => Effect.Effect<Capabilities, SignerError, Signer> = () => todo("Signer.capabilities");
