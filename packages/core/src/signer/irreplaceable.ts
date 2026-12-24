import { Effect } from "effect";
import { TxUnsupported } from "../tx/errors.ts";
import type { Sender } from "./service.ts";

/**
 * The `replace` of a signer that does not decide the nonce of what it sends, a wallet or a service:
 * a call sent at another nonce would be made twice. `instead` says where its user can do it.
 */
export const irreplaceable =
  (instead: string): Sender["Service"]["replace"] =>
  () =>
    Effect.fail(
      new TxUnsupported({
        reason: { _tag: "Replacement" },
        message: `This signer cannot send another transaction in the place of one it sent: ${instead}`,
      }),
    );
