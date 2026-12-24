/** Keystores alone: the module `Keystore` by its own path, and never `@ethect/core`. */
import * as Keystore from "@ethect/core/Keystore";

type Key = Parameters<typeof Keystore.encrypt>[0];
type Password = Parameters<typeof Keystore.decrypt>[1];

export const keyOf = (file: string, password: Password) => Keystore.decrypt(file, password);
export const fileOf = (key: Key, password: Password) => Keystore.encrypt(key, password);
export const isWrong = (error: Keystore.Error) => error.reason._tag === "WrongPassword";
/** Names no type of the library: what the function gives is found through its path. */
export const wrapped = <const Name extends string>(name: Name) => ({
  name,
  open: Keystore.decrypt,
});
