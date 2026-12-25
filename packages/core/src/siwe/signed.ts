import { Schema } from "effect";
import * as Hex from "../primitives/Hex.ts";

/** A sign-in message and its signature: what a browser sends to the server. Plain data. */
// No interface: beside a value of its name, a linter takes one for a class, and each spread for a fault.
export type Signed = {
  /** The text that was signed. */
  readonly message: string;
  readonly signature: Hex.Hex;
};

/** Its Schema, for the body of a request. */
export const Signed: Schema.Codec<
  Signed,
  { readonly message: string; readonly signature: string }
> = Schema.Struct({ message: Schema.String, signature: Hex.schema });

/**
 * The most bytes a signature has. That of a key has 65. That of a contract account is as long
 * as the contract wants: 65 bytes per owner of a multisig, and the call that deploys the account
 * when it is not there yet (ERC-6492). It is sent whole to the node.
 */
export const MAX_SIGNATURE = 32_768;

/**
 * Whether something is whole bytes, and no more than a signature has. None at all is some
 * contracts' own.
 */
export const isSignature = (value: unknown): value is Hex.Hex =>
  typeof value === "string" &&
  value.length <= 2 + 2 * MAX_SIGNATURE &&
  value.length % 2 === 0 &&
  Hex.isHex(value);
