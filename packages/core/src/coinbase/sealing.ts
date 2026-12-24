/**
 * The keys of a page and of the wallet, and what they say to each other under them.
 *
 * ```text
 * a key pair    ECDH over P-256. The private key as PKCS #8, the public one as SPKI, in hex, no 0x
 * the secret    of one side's private key and the other's public one, both sides the same: AES-GCM 256
 * a message     its JSON, sealed with 12 random bytes of its own: { iv, cipherText }
 * ```
 */
import { Effect, Redacted } from "effect";
import { fromDigits } from "../crypto/bytes.ts";
import * as Hex from "../primitives/Hex.ts";
import { type Failure, internal, unopened } from "./failures.ts";

/** A key pair, as it is kept. */
export interface Keys {
  readonly private: Redacted.Redacted<string>;
  readonly public: string;
}

/** A message nobody but the two sides can read. */
export interface Sealed {
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly cipherText: ArrayBuffer;
}

const CURVE = { name: "ECDH", namedCurve: "P-256" };

const digits = (bytes: ArrayBuffer) => Hex.fromBytes(new Uint8Array(bytes)).slice(2);
const bytes = (hex: string) => new Uint8Array(fromDigits(hex));

/**
 * The browser's own cryptography. It gives it to a page served over https, and to localhost. The
 * first browsers that had `subtle` had no `randomUUID`, which names the requests and the window.
 */
export const available: Effect.Effect<SubtleCrypto, Failure> = Effect.suspend(() => {
  const crypto = globalThis.crypto as Partial<Crypto> | undefined;
  return crypto?.subtle === undefined || crypto.randomUUID === undefined
    ? Effect.fail(
        unopened(
          "The browser gives no cryptography to this page: it has to be served over https, or from localhost, to a browser of 2022 or later",
        ),
      )
    : Effect.succeed(crypto.subtle);
});

const subtly = <A>(
  use: (subtle: SubtleCrypto) => Promise<A>,
  message: string,
): Effect.Effect<A, Failure> =>
  Effect.flatMap(available, (subtle) =>
    // what went wrong is left out: it may hold what was being read
    Effect.tryPromise({ try: () => use(subtle), catch: () => internal(message) }),
  );

/** A new key pair. */
export const generate: Effect.Effect<Keys, Failure> = subtly(async (subtle) => {
  const pair = await subtle.generateKey(CURVE, true, ["deriveKey"]);
  return {
    private: Redacted.make(digits(await subtle.exportKey("pkcs8", pair.privateKey))),
    public: digits(await subtle.exportKey("spki", pair.publicKey)),
  };
}, "The keys of this page could not be made");

/** The secret this side shares with the one whose public key is `other`. */
export const secret = (own: Keys, other: string): Effect.Effect<CryptoKey, Failure> =>
  subtly(async (subtle) => {
    const mine = await subtle.importKey("pkcs8", bytes(Redacted.value(own.private)), CURVE, false, [
      "deriveKey",
    ]);
    const theirs = await subtle.importKey("spki", bytes(other), CURVE, false, []);
    return subtle.deriveKey(
      { name: "ECDH", public: theirs },
      mine,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }, "The keys of this page and of the wallet do not fit together");

/** Seals a message. */
export const seal = (key: CryptoKey, message: unknown): Effect.Effect<Sealed, Failure> =>
  subtly(async (subtle) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const text = new TextEncoder().encode(JSON.stringify(message));
    return { iv, cipherText: await subtle.encrypt({ name: "AES-GCM", iv }, key, text) };
  }, "The request cannot be written as JSON");

/** Opens a message the other side sealed. */
export const open = (key: CryptoKey, { iv, cipherText }: Sealed): Effect.Effect<unknown, Failure> =>
  subtly(async (subtle) => {
    const text = await subtle.decrypt({ name: "AES-GCM", iv }, key, cipherText);
    return JSON.parse(new TextDecoder().decode(text)) as unknown;
  }, "What the wallet answered cannot be read with the keys of this page");
