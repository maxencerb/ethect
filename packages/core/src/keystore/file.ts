/** The text of a keystore, read into what decrypts it. Nothing here does any work of a password. */
import { Predicate, Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import { KeystoreError } from "./errors.ts";

/** What makes a key of a password: scrypt or PBKDF2, with what each costs. */
export type Kdf = { readonly salt: Uint8Array } & (
  | { readonly name: "scrypt"; readonly N: number; readonly r: number; readonly p: number }
  | { readonly name: "pbkdf2"; readonly c: number }
);

/** A keystore, once every field of it was checked. */
export interface File {
  readonly kdf: Kdf;
  readonly iv: Uint8Array;
  /** The key, encrypted: 32 bytes, or fewer when the zeros it starts with were left out. */
  readonly ciphertext: Uint8Array;
  /** 64 lowercase digits, with no prefix. */
  readonly mac: string;
  /** With the `0x` prefix, in lowercase. A file may name none. */
  readonly address: string | undefined;
}

type Read<A> = Result.Result<A, KeystoreError>;

/**
 * The most rounds a file may ask for: `n * r * p` of scrypt, or `c` of PBKDF2. It is twice what
 * geth asks for. For scrypt it is 512 MiB too, as a round of it holds 128 bytes.
 */
const MOST_ROUNDS = 2 ** 22;

/**
 * The most a file may ask of `r * p`, which geth and the specification leave at 8. scrypt starts
 * and ends with a hash of `128 * r * p` bytes that nothing can cut or interrupt.
 */
const MOST_WIDE = 1024;

const refused = (reason: KeystoreError["reason"], message: string) =>
  Result.fail(new KeystoreError({ reason, message }));

/** Names the field, and never quotes it: what was given may be a key that is no file. */
const invalid = (field: string, expected: string) =>
  refused(
    { _tag: "InvalidFile" },
    `The file is not a keystore: expected ${field} to be ${expected}`,
  );

/** An object with its names in lowercase: ethers 5 writes `Crypto` where the others do `crypto`. */
const fields = (value: unknown): Record<string, unknown> =>
  Predicate.isObject(value)
    ? Object.fromEntries(Object.entries(value).map(([name, held]) => [name.toLowerCase(), held]))
    : {};

/** The digits of hex, with the `0x` prefix or without it. `size` is in bytes: any when absent. */
const digits = (field: string, value: unknown, size?: number, least = size): Read<string> => {
  const text = Predicate.isString(value)
    ? /^(?:0x)?((?:[\da-f]{2})*)$/i.exec(value)?.[1]
    : undefined;
  const isSized =
    size === undefined ||
    (text !== undefined && text.length <= size * 2 && text.length >= (least ?? 0) * 2);
  if (text !== undefined && isSized) return Result.succeed(text.toLowerCase());
  const range = least === size ? size : `${least} to ${size}`;
  return invalid(field, size === undefined ? "hex" : `${range} bytes of hex`);
};

const bytes = (field: string, value: unknown, size?: number, least?: number): Read<Uint8Array> =>
  Result.map(digits(field, value, size, least), (text) => Bytes.fromDigits(text));

/** A whole number of `least` or more. One that is far too large is left to the limits below. */
const count = (field: string, value: unknown, least = 1): Read<number> =>
  Number.isInteger(value) && (value as number) >= least
    ? Result.succeed(value as number)
    : invalid(field, `a whole number, ${least} or more`);

const kdfOf = (name: unknown, params: Record<string, unknown>): Read<Kdf> =>
  Result.gen(function* () {
    if (!Predicate.isString(name)) return yield* invalid("`kdf`", "a name");
    if (name !== "scrypt" && name !== "pbkdf2")
      return yield* refused(
        { _tag: "Unsupported" },
        "The key derivation of this file is not known here: `scrypt` and `pbkdf2` are",
      );
    // Only the first 32 bytes are ever used, and they do not depend on how many are asked for.
    yield* count("`dklen`", params["dklen"], 32);
    const salt = yield* bytes("`salt`", params["salt"]);
    const kdf: Kdf =
      name === "scrypt"
        ? {
            name,
            salt,
            N: yield* count("`n`", params["n"], 2),
            r: yield* count("`r`", params["r"]),
            p: yield* count("`p`", params["p"]),
          }
        : { name, salt, c: yield* count("`c`", params["c"]) };
    if (kdf.name === "scrypt" && !Number.isInteger(Math.log2(kdf.N)))
      return yield* invalid("`n`", "a power of two");
    if (kdf.name === "pbkdf2" && params["prf"] !== "hmac-sha256")
      return yield* refused(
        { _tag: "Unsupported" },
        "PBKDF2 is known here with `hmac-sha256` only",
      );
    const rounds = kdf.name === "scrypt" ? kdf.N * kdf.r * kdf.p : kdf.c;
    if (rounds > MOST_ROUNDS)
      return yield* refused(
        { _tag: "TooCostly" },
        `The file asks for ${rounds} rounds of ${name}, and at most ${MOST_ROUNDS} are done here`,
      );
    if (kdf.name === "scrypt" && kdf.r * kdf.p > MOST_WIDE)
      return yield* refused(
        { _tag: "TooCostly" },
        `The file asks for scrypt with \`r\` times \`p\` of ${kdf.r * kdf.p}, and at most ${MOST_WIDE} is done here`,
      );
    return kdf;
  });

/** Reads the text of a keystore, or says what is wrong with it. */
export const read = (text: string): Read<File> =>
  Result.gen(function* () {
    // What the parser fails with quotes the text: it is dropped. A byte order mark is trimmed.
    const parsed = Result.getOrUndefined(Result.try((): unknown => JSON.parse(text.trim())));
    // An empty Address after address would leave the key with no address to check.
    if (
      Predicate.isObject(parsed) &&
      Object.keys(parsed).filter((name) => name.toLowerCase() === "address").length > 1
    )
      return yield* invalid("`address`", "given only once");
    const file = fields(parsed);
    const crypto = fields(file["crypto"]);
    if (!Predicate.isObject(file["crypto"]))
      return yield* refused(
        { _tag: "InvalidFile" },
        "The file is not a keystore: expected JSON with a `version` and a `crypto` object",
      );
    if (file["version"] === undefined) return yield* invalid("`version`", "3");
    // the first files wrote it as text
    if (file["version"] !== 3 && file["version"] !== "3")
      return yield* refused({ _tag: "Unsupported" }, "Only version 3 of the format is read here");
    if (!Predicate.isString(crypto["cipher"])) return yield* invalid("`cipher`", "a name");
    if (crypto["cipher"] !== "aes-128-ctr")
      return yield* refused(
        { _tag: "Unsupported" },
        "The cipher of this file is not known here: `aes-128-ctr` is",
      );
    return {
      iv: yield* bytes("`iv`", fields(crypto["cipherparams"])["iv"], 16),
      // the first files of geth left out the zeros a key starts with
      ciphertext: yield* bytes("`ciphertext`", crypto["ciphertext"], 32, 1),
      mac: yield* digits("`mac`", crypto["mac"], 32),
      // some tools leave it empty, so that the file does not say whose it is
      address: file["address"] ? `0x${yield* digits("`address`", file["address"], 20)}` : undefined,
      kdf: yield* kdfOf(crypto["kdf"], fields(crypto["kdfparams"])),
    };
  });
