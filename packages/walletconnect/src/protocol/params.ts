/**
 * What the messages of the other side hold, for each method that is read here. It is what the message
 * may have: see `Read.field`.
 */
import { Schema } from "effect";
import { field, reading } from "./read.ts";

const Fields = Schema.Record(Schema.String, Schema.Unknown);

/** What a wallet answers to a `wc_sessionPropose` that it approves. */
export const approval = reading(Schema.Struct({ responderPublicKey: field(Schema.String) }));

/** `wc_sessionSettle`: what the wallet approved. */
export const settle = reading(
  Schema.Struct({
    controller: field(Schema.Struct({ metadata: field(Schema.Unknown) })),
    /** For `Namespaces.read`. */
    namespaces: field(Schema.Unknown),
    /** Seconds since 1970. */
    expiry: field(Schema.Int),
    sessionProperties: field(Fields),
    scopedProperties: field(Fields),
  }),
);

/** `wc_sessionUpdate`: what the wallet approves from now on. */
export const update = reading(Schema.Struct({ namespaces: field(Schema.Unknown) }));

/**
 * `wc_sessionExtend`. The specification has the new expiry in it, and the SDK leaves each side to
 * count.
 */
export const extend = reading(Schema.Struct({ expiry: field(Schema.Int) }));

/** `wc_sessionEvent`: an event of EIP-1193, on a chain. */
export const event = reading(
  Schema.Struct({
    event: field(Schema.Struct({ name: field(Schema.String), data: field(Schema.Unknown) })),
    /** For `Namespaces.chainOf`: each wallet writes it in its own way. */
    chainId: field(Schema.Unknown),
  }),
);
