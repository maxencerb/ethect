/** What an authenticator writes, as contracts read it. */
import * as Base64Url from "effect/encoding/Base64Url";
import * as Bytes from "../../crypto/bytes.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";

/** The two integers of a signature. */
export interface Scalars {
  readonly r: bigint;
  readonly s: bigint;
}

/** The P-256 curve: `y² = x³ - 3x + B` modulo `PRIME`, and how many points it has. */
const PRIME = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/**
 * Whether `x ‖ y` is a point of the curve. Nobody can sign for one that is not, and an account
 * made of it has an address like any other.
 */
export const isPoint = (publicKey: Hex.Hex): boolean => {
  if (!/^0x[0-9a-f]{128}$/i.test(publicKey)) return false;
  const [x, y] = [BigInt(publicKey.slice(0, 66)), BigInt(`0x${publicKey.slice(66)}`)];
  return x < PRIME && y < PRIME && (y * y - (x * x * x - 3n * x + B)) % PRIME === 0n;
};

const isScalar = (value: bigint) => value > 0n && value < ORDER;

/** Whether a passkey can have written these numbers. A contract refuses any other. */
export const inRange = ({ r, s }: Scalars): boolean => isScalar(r) && isScalar(s);

/**
 * The lower of the two values `s` can have: both are signatures of the same bytes, an
 * authenticator gives either, and contracts take one so that nobody can make a second signature
 * out of a first one.
 */
export const low = (s: bigint): bigint => (s > ORDER / 2n ? ORDER - s : s);

/**
 * `r` and `s` out of the DER an authenticator writes: `30 length 02 length r 02 length s`.
 * `undefined` for anything else.
 */
export const scalarsOf = (der: Uint8Array): Scalars | undefined => {
  const integer = (at: number) => {
    const end = at + 2 + (der[at + 1] ?? Number.NaN);
    return der[at] === 2 && end <= der.length
      ? { value: Bytes.toUint(der.subarray(at + 2, end)), end }
      : undefined;
  };
  const r = der[0] === 0x30 ? integer(2) : undefined;
  const s = r && integer(r.end);
  return r && s && { r: r.value, s: s.value };
};

/** What comes before a public key of the P-256 curve in the format browsers export one (SPKI). */
const SPKI = Hex.fromBytes(
  Uint8Array.from([
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
    0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04,
  ]),
);

/**
 * `x ‖ y` out of a public key as `getPublicKey()` gives it. `undefined` for one of another curve.
 */
export const publicKeyOf = (spki: Uint8Array): Hex.Hex | undefined => {
  const hex = Hex.fromBytes(spki);
  return spki.length === 91 && hex.startsWith(SPKI) ? `0x${hex.slice(SPKI.length)}` : undefined;
};

/**
 * The same out of a COSE key: `-2: x, -3: y`, each 32 bytes. For a browser without `getPublicKey`.
 */
export const publicKeyIn = (attestation: Uint8Array): Hex.Hex | undefined => {
  const [, x, y] =
    /215820([0-9a-f]{64})225820([0-9a-f]{64})/.exec(Hex.fromBytes(attestation)) ?? [];
  return x === undefined || y === undefined ? undefined : `0x${x}${y}`;
};

/**
 * Where the type and the challenge are in the JSON a browser made, which is what a contract is
 * told. `undefined` when it was made for something else than a signature, or for another challenge.
 */
export const placesIn = (
  clientDataJson: string,
  challenge: Hash.Hash,
): { readonly type: bigint; readonly challenge: bigint } | undefined => {
  // the browser writes both first, before anything that is not ASCII: a character is a byte
  const type = clientDataJson.indexOf('"type":"webauthn.get"');
  const at = clientDataJson.indexOf(
    `"challenge":"${Base64Url.encode(Bytes.fromDigits(challenge, 2))}"`,
  );
  return type < 0 || at < 0 ? undefined : { type: BigInt(type), challenge: BigInt(at) };
};
