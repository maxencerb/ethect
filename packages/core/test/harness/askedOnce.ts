import { Effect } from "effect";
import { Transport } from "../../src/index.ts";

/** Each request is sent once: for the suites of what one failure does. */
export const askedOnce = Effect.provideService(Transport.Retries, { while: () => false });
