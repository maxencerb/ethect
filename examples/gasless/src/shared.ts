import { Schema } from "effect";
import { Address, Hash, Hex } from "@ethect/core";
import { Passkey } from "@ethect/core/erc4337";

// What the page and its server say to each other.

/** An account, and which of its owners a device is. */
export const Owner = Schema.Struct({ address: Address.schema, ownerIndex: Schema.Number });
export type Owner = typeof Owner.Type;

/** What a device tells of itself once it has a passkey. `joins`: an account that is there. */
export const NewDevice = Schema.Struct({
  passkey: Passkey.Credential,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  joins: Schema.Boolean,
});
export type NewDevice = typeof NewDevice.Type;

/** What the server knows of a device: its account once it has one, and the names of the others. */
export const Device = Schema.Struct({
  ...NewDevice.fields,
  owner: Schema.NullOr(Owner),
  devices: Schema.Array(Schema.String),
});
export type Device = typeof Device.Type;

/** A device that asks to be let in: what the first one is shown. */
export const Joining = Schema.Struct({ name: Schema.String, publicKey: Hex.schema });
export type Joining = typeof Joining.Type;
export const Invitation = Schema.Struct({ address: Address.schema });

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // none that looks like another

/** How many letters a code has. With ten, somebody could look for a passkey that has the same. */
export const LENGTH = 15;

/** Letters as the page shows them: `ABCDE-FGHJK-MNPQR`. */
export const inGroups = (letters: string) => (letters.match(/.{1,5}/g) ?? []).join("-");

/**
 * The code a person reads on one device and types on the other. It comes from the public key, so the
 * server cannot put a passkey of its own in between: that one has another code.
 */
export const codeOf = (publicKey: Hex.Hex): string => {
  let number = BigInt(Hash.keccak256Utf8(publicKey));
  let code = "";
  for (let index = 0; index < LENGTH; index++) {
    code += LETTERS[Number(number % BigInt(LETTERS.length))];
    number /= BigInt(LETTERS.length);
  }
  return inGroups(code);
};
