/** What is held for a transport, and made at its first use. */
import { memoize } from "effect/Function";
import type { Transport } from "../transport/service.ts";

/** Makes one value per transport on first use. It lives as long as the transport. */
export const perTransport: <A extends object>(
  make: (transport: Transport["Service"]) => A,
) => (transport: Transport["Service"]) => A = memoize;
