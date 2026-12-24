import { Effect } from "effect";
import type * as Address from "../primitives/Address.ts";
import * as Signer from "../signer/Signer.ts";
import type { SiweMalformed } from "./errors.ts";
import { make } from "./message.ts";
import type { Fields, Signed } from "./Siwe.ts";

/**
 * Writes the sign-in message and has the `Signer` in context sign it. What it
 * gives is what the server verifies.
 *
 * ```text
 * service   Signer
 * wallet    eth_accounts, or the accounts of the connection, when `address` is left out
 *           personal_sign, of the text
 * ```
 */
export const signIn: (
  fields: Omit<Fields, "address"> & {
    /** Default: the first account of the signer. */
    readonly address?: Address.Address;
  },
) => Effect.Effect<Signed, SiweMalformed | Signer.Rejected | Signer.Error, Signer.Signer> =
  Effect.fnUntraced(function* (fields) {
    const from = fields.address ?? (yield* Signer.address);
    const message = yield* make({ ...fields, address: from });
    const signature = yield* Signer.signMessage(message.text, { from });
    return { message: message.text, signature };
  });
