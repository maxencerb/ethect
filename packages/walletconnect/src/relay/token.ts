/**
 * How a client says to a relay who it is: a JSON Web Token (did-jwt) it signs for itself.
 *
 * ```text
 * iss   the client: did:key:z… of its Ed25519 public key
 * sub   32 random bytes
 * aud   the relay it is for: its URL with no query
 * iat   now, in seconds.  exp   a day later
 * ```
 *
 * Nobody hands out these keys: the relay only knows a client again by the one it used before.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { Redacted } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Base58 from "./base58.ts";

/** 32 bytes an identity is made from. */
export type Seed = Redacted.Redacted<Uint8Array>;

const DID = "did:key:z";
/** What the bytes of a `did:key` of an Ed25519 key start with. */
const ED25519 = [0xed, 0x01] as const;

/** The identity of a client, as the relay writes it. */
export const idOf = (seed: Seed): string =>
  `${DID}${Base58.encode(
    new Uint8Array([...ED25519, ...ed25519.getPublicKey(Redacted.value(seed))]),
  )}`;

/** The public key of an identity. `undefined` for what is none, or is of another kind of key. */
export const keyOf = (id: string): Uint8Array | undefined => {
  if (!id.startsWith(DID) || id.length > 64) return undefined;
  const bytes = Base58.decode(id.slice(DID.length));
  return bytes?.length === 34 && bytes[0] === ED25519[0] && bytes[1] === ED25519[1]
    ? bytes.subarray(2)
    : undefined;
};

const json = (value: object) => Base64Url.encode(JSON.stringify(value));

const DAY = 24 * 60 * 60;

/** A token for a relay, good for a day from `now`, which is in seconds. */
export const sign = (
  seed: Seed,
  { audience, subject, now }: { readonly audience: string; readonly subject: string; now: number },
): string => {
  const signed = `${json({ alg: "EdDSA", typ: "JWT" })}.${json({
    iss: idOf(seed),
    sub: subject,
    aud: audience,
    iat: now,
    exp: now + DAY,
  })}`;
  const signature = ed25519.sign(new TextEncoder().encode(signed), Redacted.value(seed));
  return `${signed}.${Base64Url.encode(signature)}`;
};
