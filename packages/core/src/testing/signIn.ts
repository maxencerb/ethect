/**
 * What a page asks beside a connection, to sign in with the same prompt (ERC-7846), from the side
 * of the wallet: the capability `signInWithEthereum`, as the message its user signs.
 */
import { Effect, Schema } from "effect";
import type * as Address from "../primitives/Address.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as Siwe from "../siwe/message.ts";
import type { Failure } from "./MockProvider.ts";

/** The capability as it is on the wire: the chain id in hex, and the times as text. */
const Asked = Schema.Struct({
  domain: Schema.String,
  uri: Schema.String,
  nonce: Schema.String,
  chainId: Quantity.numberSchema,
  scheme: Schema.optionalKey(Schema.String),
  statement: Schema.optionalKey(Schema.String),
  issuedAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  expirationTime: Schema.optionalKey(Schema.DateTimeUtcFromString),
  notBefore: Schema.optionalKey(Schema.DateTimeUtcFromString),
  requestId: Schema.optionalKey(Schema.String),
  resources: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** The text an account signs. A domain and a URI that are left out are those of the page. */
export const textOf = (
  capability: unknown,
  address: Address.Address,
): Effect.Effect<string, Failure> => {
  const page = globalThis.location;
  return Schema.decodeUnknownEffect(Asked)({
    ...(page === undefined ? {} : { domain: page.host, uri: page.origin }),
    ...(capability as object),
  }).pipe(
    Effect.flatMap((fields) => Siwe.make({ ...fields, address })),
    Effect.map(({ text }) => text),
    Effect.mapError(({ message }) => ({
      code: -32602,
      message: `The wallet cannot sign this sign-in: ${message}`,
    })),
  );
};
