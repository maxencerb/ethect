import { Data, Effect, Redacted } from "effect";
import { Keystore, Signer } from "@ethect/core";

// The key of the wallet, in the storage of this browser, encrypted with a password.
const PLACE = "wallet.key";

class KeyExists extends Data.TaggedError("KeyExists")<{ readonly message: string }> {}

/** Whether this browser has a wallet already. Another tab may just have made it. */
export const exists = () => localStorage.getItem(PLACE) !== null;

/** Makes a key, and keeps it. Never in the place of one that is there: that one would be lost. */
export const create = (password: string) =>
  Effect.gen(function* () {
    const key = yield* Signer.generatePrivateKey;
    const file = yield* Keystore.encrypt(key, Redacted.make(password)); // takes about a second
    if (exists()) {
      return yield* new KeyExists({
        message: "Another tab has just made a wallet. Load this page again to open it",
      });
    }
    localStorage.setItem(PLACE, file);
    return key;
  });

/** The key, for who knows the password. */
export const open = (password: string) =>
  Effect.suspend(() =>
    Keystore.decrypt(localStorage.getItem(PLACE) ?? "", Redacted.make(password)),
  );
