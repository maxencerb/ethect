import { quoted } from "../internal/quoted.ts";
import { TxLost } from "./errors.ts";

/**
 * How much of a text that cannot be read is said: its `_tag`, or enough of a hash to find it. The text
 * may be a secret under the wrong name, and this is far from the whole of a private key.
 */
const SAID = 24;

/** What a text that was stored fails with when it cannot be read. `cause` says what to do of it. */
export const unreadable = (text: string, cause?: TxLost["cause"]): TxLost =>
  new TxLost({
    reason: { _tag: "Unreadable", begins: quoted(text, SAID) },
    receipts: [],
    ...(cause !== undefined && { cause }),
  });
