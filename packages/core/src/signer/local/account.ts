import { type Effect, Layer } from "effect";
import type * as Call from "../../call/Call.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Rejected, SignerError } from "../errors.ts";
import { Signer, type TypedData } from "../service.ts";
import { service } from "./local.ts";
import type { LocalOptions } from "./nonces.ts";

/** A transaction with every field decided, ready to be signed. Flat: the call, then its fields. */
export interface Unsigned extends Call.Encoded, Omit<Tx.Fields, "nonce" | "gas"> {
  readonly chainId: number;
  readonly nonce: number;
  readonly gas: bigint;
}

/**
 * An account that signs here: a hardware wallet, a remote signer. Each of its
 * three functions gives a signature, `r ‖ s ‖ v` in 65 bytes or `r ‖ s` in 64.
 */
export interface Account {
  readonly address: Address.Address;
  readonly signTransaction: (
    transaction: Unsigned,
  ) => Effect.Effect<Hex.Hex, Rejected | SignerError>;
  readonly signMessage: (message: Hex.Hex) => Effect.Effect<Hex.Hex, Rejected | SignerError>;
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex.Hex, Rejected | SignerError>;
}

/** An account that signs transactions, messages and typed data itself. */
export const make = (account: Account, options?: LocalOptions): Layer.Layer<Signer> =>
  Layer.succeed(Signer)(service(account, options));
