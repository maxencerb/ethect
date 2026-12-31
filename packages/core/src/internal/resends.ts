/**
 * Whether who asks where a handle stands wants what it holds to be sent again when nobody has it. Only
 * `Tx.sendOnce` does: it has the payment to make, once, and the same bytes can be mined once. A
 * `Tx.wait` sends no operation. It is an effect: that one makes what is under its key its own first. The
 * smart account runs it: `erc4337/account/status.ts`.
 */
import { Context, Effect } from "effect";

export const Resends: Context.Reference<Effect.Effect<boolean>> = Context.Reference<
  Effect.Effect<boolean>
>("@ethect/core/Tx/Resends", { defaultValue: () => Effect.succeed(false) });
