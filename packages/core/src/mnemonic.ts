/**
 * `@ethect/core/mnemonic`: seed phrases. An entry point of its own, and one more for each word
 * list (`@ethect/core/mnemonic/english`), so that an application that reads no phrase ships
 * neither the derivation nor a list, and one that reads some ships the lists it names.
 */
export * as Mnemonic from "./mnemonic/Mnemonic.ts";
