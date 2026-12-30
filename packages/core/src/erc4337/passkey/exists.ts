import { Data } from "effect";

/**
 * Error: the device has one of the passkeys that `exclude` names, so it made no other. The person
 * agreed, and can sign with the one that is there. Exported as `Passkey.Exists`.
 */
export class PasskeyExists extends Data.TaggedError("PasskeyExists")<{
  readonly message: string;
}> {}

export const exists = () =>
  new PasskeyExists({
    message: "This device has a passkey for this account already, and no other was made",
  });
