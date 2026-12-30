/**
 * 20-byte Ethereum account addresses.
 *
 * ```text
 * in memory     lowercase: two addresses compare with ===, and key a Map
 * written out   EIP-55: in every request, to a node or a wallet, and in JSON text
 * read in       any case, made lowercase
 * ```
 *
 * An {@link Address} is lowercase, so that reading one costs no hash: a node's
 * answers hold many. It is written in its EIP-55 form, the one form every
 * wallet takes, which {@link checksum} gives for display too. The last 8,192
 * checksums are kept, so an address written again costs no hash. In ABI data an
 * address is bytes, with no case.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { Brand, Data, Effect, Result, Schema, SchemaGetter, SchemaTransformation } from "effect";
import { addressOf } from "../crypto/addressOf.ts";
import * as Bytes from "../crypto/bytes.ts";
import * as Rlp from "../crypto/Rlp.ts";
import * as Bounded from "../internal/bounded.ts";
import * as Plain from "../internal/plain.ts";
import { LONGEST, numberOf, quoted, textOf, typed } from "../internal/quoted.ts";
import type { Hash } from "./Hash.ts";
import * as Hex from "./Hex.ts";

/** A validated, lowercase, `0x`-prefixed 20-byte address. */
export type Address = Hex.Hex & Brand.Brand<"Address">;

/** An EIP-55 checksummed address. */
export type ChecksumAddress = Hex.Hex & Brand.Brand<"ChecksumAddress">;

/** A string that is not an address, or whose mixed case is not a valid EIP-55 checksum. */
class AddressError extends Data.TaggedError("AddressError")<{
  /**
   * What is wrong with it:
   *
   * - `Length`: there are more or fewer than 40 characters after `0x`
   * - `Characters`: it does not start with `0x`, or a character after that is no hex digit
   * - `Checksum`: its capital letters are not those of its checksum: one character is mistyped
   * - `Nonce`: of {@link fromCreate} alone. The nonce is no whole number from 0
   */
  readonly reason:
    | { readonly _tag: "Length" }
    | { readonly _tag: "Characters" }
    | { readonly _tag: "Checksum" }
    | { readonly _tag: "Nonce" };
  /**
   * The text, as it was given, for a form that shows it. It may hold what was typed by mistake,
   * such as a private key, so do not log it.
   */
  readonly value: string;
  /**
   * What is wrong with it, for the person who typed it, and for a log: of a text longer than an
   * address, which can be a private key, it says the length and quotes nothing.
   */
  readonly message: string;
}> {}

export { AddressError as Error };

/**
 * The checksums last computed, by lowercase address: as many as viem keeps, the oldest dropped
 * first.
 */
const checksums = Bounded.make<string, ChecksumAddress>(8192);

// The digits as ASCII, and the checksum as it is written: one buffer of each, filled and read
// within one call, so that a checksum allocates nothing but its text.
const digits = new Uint8Array(40);
const written = new Uint8Array(42);
const ascii = new TextDecoder();

const toChecksum = (lower: string): ChecksumAddress => {
  const kept = Bounded.get(checksums, lower);
  if (kept !== undefined) return kept;
  written[0] = 48; // 0
  written[1] = 120; // x
  for (let i = 0; i < 40; i++) digits[i] = lower.charCodeAt(i + 2);
  // the hash of the digits as text, read as bytes: digit `i` is checked against its nibble
  const hash = keccak_256(digits);
  for (let i = 0; i < 40; i++) {
    const code = digits[i]!;
    const nibble = i % 2 === 0 ? hash[i >> 1]! >> 4 : hash[i >> 1]! & 15;
    // a letter is a capital where its nibble is 8 or more
    written[i + 2] = nibble >= 8 && code >= 97 ? code - 32 : code;
  }
  const checksummed = ascii.decode(written) as ChecksumAddress;
  Bounded.set(checksums, lower, checksummed);
  return checksummed;
};

const ADDRESS_REGEXP = /^0x[0-9a-fA-F]{40}$/;
const LOWER_ADDRESS_REGEXP = /^0x[0-9a-f]{40}$/;
const UPPER_ADDRESS_REGEXP = /^0x[0-9A-F]{40}$/;

/** `value` in lowercase when it is a valid address. */
const read = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !ADDRESS_REGEXP.test(value)) return undefined;
  const lower = value.toLowerCase();
  // lowercase and capitals carry no checksum; mixed case is one, and has to hold
  return lower === value || UPPER_ADDRESS_REGEXP.test(value) || toChecksum(lower) === value
    ? lower
    : undefined;
};

/** What shows nothing of its own: a control, a space of any width, a mark that goes on a letter. */
const UNSEEN = /[\p{C}\p{Z}\p{M}]/u;

/**
 * A character a message names. One that is not of ASCII may look like one that is: it has its
 * number.
 */
const named = (character: string): string => {
  if (character === " ") return "a space";
  if (UNSEEN.test(character)) return numberOf(character);
  return character < "\x80" ? `“${character}”` : `“${character}” (${numberOf(character)})`;
};

/**
 * An address but for what is before its digits, where another character may look like `0` or `x`.
 */
const DISGUISED = /^.{0,3}?([^ -~]).{0,2}[0-9a-fA-F]{8}/u;

/** Why a value {@link read} refused is no address. */
const refusal = (value: unknown): AddressError => {
  const because = (reason: AddressError["reason"], message: string) =>
    new AddressError({ reason, value: value as string, message });
  // What is no text is named by its type: turning any value into text can throw.
  if (typeof value !== "string") {
    return because(
      { _tag: "Characters" },
      `An address is a text, and this is of type ${typeof value}`,
    );
  }
  if (value === "") {
    return because({ _tag: "Length" }, "An address is 0x and 40 characters, and this is empty");
  }
  const shown = typed(value, LONGEST, "this");
  if (!value.startsWith("0x")) {
    const [, other] = DISGUISED.exec(value) ?? [];
    const why = other === undefined ? "" : `: it has ${named(other)}`;
    return because(
      { _tag: "Characters" },
      `An address starts with 0x, and ${shown} does not${why}`,
    );
  }
  const digits = value.slice(2);
  const [wrong] = /[^0-9a-fA-F]/u.exec(digits) ?? [];
  if (wrong !== undefined) {
    return because(
      { _tag: "Characters" },
      `An address has the digits 0 to 9 and the letters a to f after 0x, and ${shown} has ${named(wrong)}`,
    );
  }
  return digits.length === 40
    ? because(
        { _tag: "Checksum" },
        `A character of ${value} is wrong: its capital letters are not those of its checksum. Copy it again`,
      )
    : because(
        { _tag: "Length" },
        `An address has 40 characters after 0x, and ${value.length > LONGEST ? "this text" : shown} has ${digits.length}`,
      );
};

/**
 * Whether `u` is a valid address. Mixed-case input must carry a valid EIP-55
 * checksum; all-lowercase and all-uppercase input is accepted as is. It does
 * not narrow to {@link Address}, which is lowercase only: {@link make} turns
 * what passes into one.
 */
export const isAddress = (u: unknown): u is Hex.Hex => read(u) !== undefined;

/** Pure variant of {@link make}, for callers that compose `Result`s. */
export const makeResult = (value: string): Result.Result<Address, AddressError> => {
  const address = read(value);
  return address === undefined ? Result.fail(refusal(value)) : Result.succeed(address as Address);
};

/** Validates an address and normalizes it to its canonical lowercase form. */
export const make = (value: string): Effect.Effect<Address, AddressError> =>
  Effect.fromResult(makeResult(value));

/**
 * The address of a constant written in the source: validated as {@link make}
 * validates it, and in lowercase. What is no address **throws** the
 * {@link AddressError}, so that a typo stops the program when the module
 * loads, before anything is sent to it.
 *
 * It is for that alone: an address a user typed, a server sent or a file holds
 * goes through {@link make}.
 */
export const makeUnsafe = (value: string): Address => Result.getOrThrow(makeResult(value));

/**
 * EIP-55 checksummed form of an already-validated address: the form every
 * address is written in, and the one to show. Cannot fail: obtain an
 * {@link Address} through {@link make} or {@link schema}. The last 8,192
 * checksums are kept, so asking again for one of them costs no hash.
 */
export const checksum = (address: Address): ChecksumAddress => toChecksum(address);

/** Whether two addresses are the same account. */
export const equals = (self: Address, that: Address): boolean => self === that;

/** The zero address. */
export const zero = "0x0000000000000000000000000000000000000000" as Address;

/**
 * The address that stands for ether where a contract takes the address of a token (ERC-7528), as
 * many swap routers do. Not every protocol uses this one: some take {@link zero}, so the
 * documentation of the contract decides.
 *
 * Nothing is there: it is no contract to call, and ether sent to it is lost. The logs of ether
 * come from another address, `Ev.ether`.
 */
export const ether = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" as Address;

/** The bytes of who creates a contract. */
const creatorOf = (from: Address): Effect.Effect<Uint8Array, AddressError> => {
  const creator = Bytes.sized(from, 20);
  return creator === undefined ? Effect.fail(refusal(from)) : Effect.succeed(creator);
};

/** The 32 bytes of a salt or of a hash, which `name` says. */
const wordOf = (name: string, value: Hex.Hex): Effect.Effect<Uint8Array, Hex.Error> => {
  const word = Bytes.sized(value, 32);
  return word === undefined
    ? Effect.fail(
        new Hex.Error({
          reason: { _tag: Hex.isHex(value) ? "Length" : "Characters" },
          value,
          message: `Expected 32 bytes in ${name}, got ${typed(value)}`,
        }),
      )
    : Effect.succeed(word);
};

/**
 * The address of the contract `from` creates with its transaction number `nonce`, or with its
 * creation number `nonce` when `from` is a contract, whose nonce starts at 1. The last 20 bytes
 * of the hash of both, in RLP.
 */
export const fromCreate = ({
  from,
  nonce,
}: {
  readonly from: Address;
  readonly nonce: number;
}): Effect.Effect<Address, AddressError> =>
  Effect.flatMap(creatorOf(from), (creator) =>
    Number.isSafeInteger(nonce) && nonce >= 0
      ? Effect.succeed(addressOf(Rlp.encode([creator, Bytes.fromUint(BigInt(nonce))])))
      : Effect.fail(
          new AddressError({
            reason: { _tag: "Nonce" },
            value: textOf(nonce),
            message: `Expected a nonce, a whole number from 0, got ${quoted(nonce)}`,
          }),
        ),
  );

/** The prime of the field secp256k1 is on: `y² = x³ + 7`, modulo it. */
const FIELD = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;

/** Whether the two coordinates, 32 bytes each, are a point of secp256k1. */
const isOnCurve = (coordinates: Uint8Array): boolean => {
  const x = Bytes.toUint(coordinates.subarray(0, 32));
  const y = Bytes.toUint(coordinates.subarray(32));
  return x < FIELD && y < FIELD && (y * y - x * x * x - 7n) % FIELD === 0n;
};

/**
 * The address of a public key: the one a KMS or an HSM gives for the key it holds, so that
 * nobody copies an address by hand. It is taken uncompressed: 65 bytes, `04`, then its two
 * coordinates.
 *
 * A key of another curve, such as P-256, has no address: it fails, and nothing is sent where
 * nobody can sign.
 */
export const fromPublicKey = (publicKey: Hex.Hex): Effect.Effect<Address, Hex.Error> => {
  const refused = (_tag: "Length" | "OutOfRange", message: string) =>
    Effect.fail(new Hex.Error({ reason: { _tag }, value: publicKey, message }));
  const bytes = Bytes.sized(publicKey, 65);
  if (bytes === undefined || bytes[0] !== 4) {
    const compressed = Bytes.sized(publicKey, 33) !== undefined;
    return refused(
      "Length",
      `Expected an uncompressed public key: 65 bytes of 0x-prefixed hex that start with 04, got ${
        compressed ? "33 bytes, a compressed one" : typed(publicKey)
      }`,
    );
  }
  const coordinates = bytes.subarray(1);
  return isOnCurve(coordinates)
    ? Effect.succeed(addressOf(coordinates))
    : refused(
        "OutOfRange",
        "The public key is no point of secp256k1: it is of another curve, or it was changed",
      );
};

const CREATE2 = Uint8Array.of(0xff);

/**
 * The address of the contract `from` creates with `CREATE2` (EIP-1014): the same whatever its
 * nonce. `initCodeHash` is the Keccak-256 of the bytecode followed by the encoded arguments of
 * the constructor. The salt is 32 bytes: `Hex.padStart(salt, 32)` makes a shorter one that long.
 */
export const fromCreate2 = ({
  from,
  salt,
  initCodeHash,
}: {
  readonly from: Address;
  readonly salt: Hex.Hex;
  readonly initCodeHash: Hash;
}): Effect.Effect<Address, AddressError | Hex.Error> =>
  Effect.map(
    Effect.all([creatorOf(from), wordOf("salt", salt), wordOf("initCodeHash", initCodeHash)]),
    (parts) => addressOf(Bytes.concat([CREATE2, ...parts])),
  );

const isValid = Schema.makeFilter<string>(
  (value) => read(value) !== undefined || refusal(value).message,
  { expected: "an address", toJsonSchema: () => ({ pattern: "^0x[0-9a-fA-F]{40}$" }) },
);

const AnyCase = Schema.String.check(isValid).pipe(
  // the check has already established what the type says
  Schema.refine((value): value is Hex.Hex => value.startsWith("0x")),
);

const isLowerAddress = (value: string): boolean => LOWER_ADDRESS_REGEXP.test(value);

// What is read of an address in an answer that is trusted (`Hex.Check`): `0x` and its length.
const hasAddressShape = (value: string): boolean =>
  value.length === 42 && value.charCodeAt(0) === 48 && value.charCodeAt(1) === 120;

/** The type of {@link wireSchema}, under a name: the types built on it stay short. */
export interface wireSchema extends Schema.decodeTo<
  Schema.brand<Schema.refine<Hex.Hex, Schema.String>, "Address">,
  Schema.String
> {
  readonly Type: Address;
}

/**
 * An address on the wire, to and from a node or a wallet. Every request and
 * every answer this library encodes or decodes goes through it.
 *
 * - **Decoding** reads 20 bytes of hex in any case, to the lowercase
 *   {@link Address}. The case is not read as a checksum: nobody typed these,
 *   and chains such as Rootstock checksum their own way (EIP-1191).
 * - **Encoding** writes the EIP-55 form. Nodes read any case, and it is the one
 *   form every wallet takes: Ambire looks accounts up by their checksum.
 */
export const wireSchema: wireSchema = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.pipe(
      // one check, after the text is lowercased: what is written has to be lowercase already
      Schema.refine(
        (value): value is Hex.Hex => isLowerAddress(value),
        Plain.trusting(
          hasAddressShape,
          Plain.tested(isLowerAddress, {
            expected: "an address of 0x and 40 hex digits, in lowercase as Address.make gives it",
            arbitraryConstraint: { patterns: [{ source: "^0x[0-9a-f]{40}$", flags: "" }] },
          }),
        ),
      ),
      Schema.brand("Address"),
    ),
    SchemaTransformation.transform<string, string>({
      decode: (value) => value.toLowerCase(),
      encode: toChecksum,
    }),
  ),
);

/**
 * Decodes any valid address (checking EIP-55 when mixed-case) into its
 * canonical lowercase {@link Address}: the schema for an address a person
 * wrote. Encodes an {@link Address} to its EIP-55 form.
 */
export const schema = AnyCase.pipe(Schema.decodeTo(wireSchema));

/** Decodes any valid address into its EIP-55 checksummed form, and encodes one as it is. */
export const checksumSchema = schema.pipe(
  Schema.decodeTo(AnyCase.pipe(Schema.brand("ChecksumAddress")), {
    decode: SchemaGetter.transform((address) => toChecksum(address)),
    encode: SchemaGetter.transform((value) => value.toLowerCase() as Address),
  }),
);
