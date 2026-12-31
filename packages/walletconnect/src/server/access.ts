/**
 * Who a client is, by the token it signed for itself (`../relay/token.ts`), or why it is refused:
 * with the words and the status of Reown's relay.
 *
 * A token is only good for the relay it names. Another relay a client was on could use it here
 * otherwise, and take its messages. So a relay has to know its own address: the one a request says
 * it asked for proves nothing, since whoever connects writes it. Without an address, a relay is one
 * of this machine, and takes the tokens that say so. That keeps out a token made for another relay,
 * and not a client from elsewhere, which can write one: the address it is served on does.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { Result, Schema } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Read from "../protocol/read.ts";
import { audienceOf } from "../relay/address.ts";
import { keyOf } from "../relay/token.ts";

export interface Refusal {
  readonly status: number;
  /** What a socket is closed with. Default 3000: another try ends the same. */
  readonly code?: number;
  readonly message: string;
}

/** How far apart the clocks of a client and of this relay may be, in seconds. */
const SKEW = 60;
/** The addresses of this machine, on any port, as `audienceOf` writes them. */
const HERE = /^wss?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/;

const refuse = (message: string, status = 401) => Result.fail<Refusal>({ status, message });

const isSigned = (key: Uint8Array, text: string, signature: string): boolean => {
  const bytes = Result.getOrUndefined(Base64Url.decode(signature));
  try {
    return bytes !== undefined && ed25519.verify(bytes, new TextEncoder().encode(text), key);
  } catch {
    // it is not as long as a signature is
    return false;
  }
};

/** The refusal of a token that is for another relay than this one. */
export const elsewhere: Refusal = {
  status: 401,
  message: "JWT validation error: Invalid audience",
};

/** Whether a token is for this relay. `own` is its address, when it was given one. */
const isFor = (audience: string, own: string | undefined): boolean => {
  const named = audienceOf(audience);
  // what is no address of a relay names none, and two of them are not the same one
  if (named === undefined || !/^wss?:/.test(named)) return false;
  return own === undefined ? HERE.test(named) : named === audienceOf(own);
};

/** What a token says: who made it, for which relay, and from when until when, in seconds. */
const claimsOf = Read.reading(
  Schema.Struct({
    iss: Read.field(Schema.String),
    aud: Read.field(Schema.String),
    iat: Read.field(Schema.Int),
    exp: Read.field(Schema.Int),
  }),
);

/** The id of the client a token is of, at a time in seconds. */
export const read = (
  token: string | null,
  now: number,
  /** The address of this relay, when it was given one. */
  url: string | undefined,
  /** How long a token is good for at most, in seconds. */
  life: number,
): Result.Result<string, Refusal> => {
  if (token === null || token === "") return refuse("JWT is missing");
  const invalid = (why: string) => refuse(`JWT validation error: ${why}`);
  const [header = "", claims = "", signature = "", ...more] = token.split(".");
  const text = Result.getOrElse(Base64Url.decodeString(claims), () => "");
  const { aud = "", exp: until = 0, iat = 0, iss: id = "" } = claimsOf(Read.json(text));
  const key = keyOf(id);
  if (more.length > 0 || key === undefined) return invalid("Invalid format");
  if (!isSigned(key, `${header}.${claims}`, signature)) return invalid("Invalid signature");
  if (!isFor(aud, url)) return Result.fail(elsewhere);
  if (until <= now - SKEW) return invalid(`JWT Token is expired: ${until}`);
  if (until > now + life + SKEW)
    return invalid(`The token lasts too long: ${life} seconds at most`);
  if (iat > now + SKEW) return invalid("JWT Token is not yet valid");
  return Result.succeed(id);
};
