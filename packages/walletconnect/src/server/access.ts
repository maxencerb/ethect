/**
 * Who a client is, by the token it signed for itself (`../relay/token.ts`), or why it is refused: with
 * the words and the status of Reown's relay.
 *
 * A token is only good for the relay it names. Another relay a client was on could use it here
 * otherwise, and take its messages.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { Result } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Read from "../protocol/read.ts";
import { audienceOf } from "../relay/address.ts";
import * as Base58 from "../relay/base58.ts";

export interface Refusal {
  readonly status: number;
  readonly message: string;
}

/** Longer than any token: what is above is not read. */
const LONGEST = 2000;
/** How far apart the clocks of a client and of this relay may be, in seconds. */
const SKEW = 60;
const DID = "did:key:z";

const refuse = (message: string, status = 401) => Result.fail<Refusal>({ status, message });

/** The public key of a `did:key` of Ed25519. */
const keyOf = (id: string): Uint8Array | undefined => {
  if (!id.startsWith(DID) || id.length > 64) return undefined;
  const bytes = Base58.decode(id.slice(DID.length));
  return bytes?.length === 34 && bytes[0] === 0xed && bytes[1] === 0x01
    ? bytes.subarray(2)
    : undefined;
};

const isSigned = (key: Uint8Array, text: string, signature: string): boolean => {
  const bytes = Result.getOrUndefined(Base64Url.decode(signature));
  if (bytes?.length !== 64) return false;
  try {
    return ed25519.verify(bytes, new TextEncoder().encode(text), key);
  } catch {
    return false;
  }
};

/** Whether a token is for this relay: by the address it was given, or by the one the client called. */
const isFor = (audience: string, own: string | undefined, host: string | undefined): boolean => {
  if (own !== undefined) return audienceOf(audience) === audienceOf(own);
  return URL.canParse(audience) && new URL(audience).host === host?.toLowerCase();
};

/** The id of the client a token is of, at a time in seconds. */
export const read = (
  token: string | null,
  now: number,
  relay: { readonly url: string | undefined; readonly host: string | undefined },
): Result.Result<string, Refusal> => {
  if (token === null || token === "") return refuse("JWT is missing");
  const invalid = (why: string) => refuse(`JWT validation error: ${why}`);
  const [header = "", claims = "", signature = "", ...more] =
    token.length > LONGEST ? [] : token.split(".");
  const text = Result.getOrElse(Base64Url.decodeString(claims), () => "");
  const { aud, exp, iat, iss } = Read.fields(Read.json(text));
  const id = Read.text(iss);
  const key = keyOf(id);
  if (more.length > 0 || key === undefined) return invalid("Invalid format");
  if (!isSigned(key, `${header}.${claims}`, signature)) return invalid("Invalid signature");
  if (!isFor(Read.text(aud), relay.url, relay.host)) return invalid("Invalid audience");
  if ((Read.count(exp) ?? 0) <= now - SKEW) return invalid(`JWT Token is expired: ${String(exp)}`);
  if ((Read.count(iat) ?? 0) > now + SKEW) return invalid("JWT Token is not yet valid");
  return Result.succeed(id);
};
