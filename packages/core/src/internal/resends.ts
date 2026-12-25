/**
 * Whether who asks where a handle stands wants what it holds to be sent again when nobody has it. Only
 * `Tx.sendOnce` does: it has the payment to make, once, and the same bytes can be mined once. A
 * `Tx.wait` sends no operation. The smart account reads it: `erc4337/account/status.ts`.
 */
import { Context } from "effect";

export const Resends: Context.Reference<boolean> = Context.Reference<boolean>(
  "@ethect/core/Tx/Resends",
  { defaultValue: () => false },
);
