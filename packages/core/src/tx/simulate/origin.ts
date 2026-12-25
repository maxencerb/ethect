/**
 * From whom calls are run that are not sent: the account that would send them. The one that is said,
 * else the first of the signer, as `Tx.send` takes it. The signer is asked only then, so a
 * program that says `from` needs none.
 */
import { Effect } from "effect";
import * as Address from "../../primitives/Address.ts";
import type { SignerError } from "../../signer/errors.ts";
import { sender } from "../../signer/local/sender.ts";
import { Sender } from "../../signer/service.ts";

export const origin = (
  from: Address.Address | undefined,
  calls: ReadonlyArray<unknown>,
): Effect.Effect<Address.Address, SignerError, Sender> => {
  if (from !== undefined) return Effect.succeed(from);
  // no call is from nobody: nothing is asked
  if (calls.length === 0) return Effect.succeed(Address.zero);
  return Sender.use((signer) => sender(signer, undefined));
};
