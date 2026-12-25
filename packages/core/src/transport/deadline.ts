import { Context } from "effect";

/**
 * Reference: when the program that asks a wallet gives up, in milliseconds since 1970. `undefined`,
 * the default: it waits for as long as the wallet takes.
 *
 * The `timeout` of `Tx.send`, `Tx.submit`, `Signer.signMessage`, `Signer.signTypedData` and
 * `Siwe.signIn` sets it. A provider made with `Eip1193.make` reads it in its answer, and can tell its
 * wallet, so that a person is not asked for what nobody waits for any more. WalletConnect does. A
 * browser wallet has no place for it: its prompt stays open.
 */
export const Deadline: Context.Reference<number | undefined> = Context.Reference<
  number | undefined
>("@ethect/core/Eip1193/Deadline", { defaultValue: () => undefined });
