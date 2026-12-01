/**
 * 20-byte Ethereum account addresses.
 *
 * An {@link Address} is always stored in its canonical lowercase form, so two
 * addresses can be compared with `===`. Use {@link checksum} to get the
 * EIP-55 mixed-case representation for display.
 */
import {
  Brand,
  Data,
  Effect,
  Predicate,
  Result,
  Schema,
  SchemaGetter,
  SchemaTransformation,
} from "effect";
import * as Hash from "./Hash.ts";
import * as Hex from "./Hex.ts";

/** A validated, lowercase, `0x`-prefixed 20-byte address. */
export type Address = Hex.Hex & Brand.Brand<"Address">;

/** An EIP-55 checksummed address. */
export type ChecksumAddress = Hex.Hex & Brand.Brand<"ChecksumAddress">;

/** A string that is not an address, or whose mixed case is not a valid EIP-55 checksum. */
export class InvalidAddressError extends Data.TaggedError("InvalidAddressError")<{
  readonly value: string;
  readonly message: string;
}> {}

const ADDRESS_REGEXP = /^0x[0-9a-fA-F]{40}$/;
const LOWER_ADDRESS_REGEXP = /^0x[0-9a-f]{40}$/;

const toChecksum = (lower: string): ChecksumAddress => {
  const hash = Hash.keccak256Utf8(lower.slice(2));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const char = lower[i + 2]!;
    out += parseInt(hash[i + 2]!, 16) >= 8 ? char.toUpperCase() : char;
  }
  return out as ChecksumAddress;
};

const isMixedCase = (value: string): boolean => {
  const body = value.slice(2);
  return body !== body.toLowerCase() && body !== body.toUpperCase();
};

/** Returns an error message, or `undefined` when `value` is a valid address. */
const validate = (value: unknown): string | undefined => {
  // What is no text is named by its type: turning any value into text can throw.
  if (!Predicate.isString(value)) {
    return `Expected a 0x-prefixed 20-byte hex address, got a value of type ${typeof value}`;
  }
  if (!ADDRESS_REGEXP.test(value)) {
    return `Expected a 0x-prefixed 20-byte hex address, got ${value}`;
  }
  if (isMixedCase(value) && toChecksum(value.toLowerCase()) !== value) {
    return `Invalid EIP-55 checksum for address ${value}`;
  }
  return undefined;
};

/**
 * Whether `u` is a valid address. Mixed-case input must carry a valid EIP-55
 * checksum; all-lowercase and all-uppercase input is accepted as is. It does
 * not narrow to {@link Address}, which is lowercase only: {@link make} turns
 * what passes into one.
 */
export const isAddress = (u: unknown): u is Hex.Hex => validate(u) === undefined;

/** Pure variant of {@link make}, for callers that compose `Result`s. */
export const makeResult = (value: string): Result.Result<Address, InvalidAddressError> => {
  const message = validate(value);
  return message === undefined
    ? Result.succeed(value.toLowerCase() as Address)
    : Result.fail(new InvalidAddressError({ value, message }));
};

/** Validates an address and normalizes it to its canonical lowercase form. */
export const make = (value: string): Effect.Effect<Address, InvalidAddressError> =>
  Effect.fromResult(makeResult(value));

/**
 * The address of a constant written in the source: validated as {@link make}
 * validates it, and in lowercase. What is no address **throws** the
 * {@link InvalidAddressError}, so that a typo stops the program when the module
 * loads, before anything is sent to it.
 *
 * It is the one function that throws, and only for that: an address a user
 * typed, a server sent or a file holds goes through {@link make}.
 */
export const makeUnsafe = (value: string): Address => Result.getOrThrow(makeResult(value));

/**
 * EIP-55 checksummed form of an already-validated address. Cannot fail: obtain
 * an {@link Address} through {@link make} or {@link schema}.
 */
export const checksum = (address: Address): ChecksumAddress => toChecksum(address);

/** Whether two addresses are the same account. */
export const equals = (self: Address, that: Address): boolean => self === that;

/** The zero address. */
export const zero = "0x0000000000000000000000000000000000000000" as Address;

const isValid = Schema.makeFilter<string>((value) => validate(value) ?? true, {
  expected: "an address",
});

const AnyCase = Schema.String.check(isValid).pipe(
  // the check has already established what the type says
  Schema.refine((value): value is Hex.Hex => value.startsWith("0x")),
);

/** The type of {@link wireSchema}, under a name: the types built on it stay short. */
export interface wireSchema extends Schema.decodeTo<
  Schema.brand<Schema.refine<Hex.Hex, Schema.String>, "Address">,
  Schema.String
> {}

/**
 * An address as a node or a wallet sends it: 20 bytes of hex in any case,
 * decoded to the canonical lowercase {@link Address}. The case is not read as
 * a checksum: nobody typed these, and chains such as Rootstock checksum their
 * own way (EIP-1191). Every answer this library decodes goes through it.
 */
export const wireSchema: wireSchema = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.isPattern(LOWER_ADDRESS_REGEXP, { expected: "a 0x-prefixed 20-byte hex address" }),
    ).pipe(
      Schema.refine((value): value is Hex.Hex => value.startsWith("0x")),
      Schema.brand("Address"),
    ),
    SchemaTransformation.toLowerCase(),
  ),
);

/**
 * Decodes any valid address (checking EIP-55 when mixed-case) into its
 * canonical lowercase {@link Address}: the schema for an address a person
 * wrote.
 */
export const schema = AnyCase.pipe(Schema.decodeTo(wireSchema));

/** Decodes any valid address into its EIP-55 checksummed form. */
export const checksumSchema = schema.pipe(
  Schema.decodeTo(AnyCase.pipe(Schema.brand("ChecksumAddress")), {
    decode: SchemaGetter.transform((address) => toChecksum(address)),
    encode: SchemaGetter.transform((value) => value.toLowerCase() as Address),
  }),
);
