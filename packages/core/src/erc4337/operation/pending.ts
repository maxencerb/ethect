/**
 * A signed operation as what `Tx.submit` gives: a handle that `Tx.wait` follows, that is stored as
 * text, and that holds the operation, to give it again.
 *
 * ```text
 * {"_tag":"Handle","kind":"erc4337","id":"0x…","from":"0x…","chainId":8453,
 *  "signed":"6.X_E30bD9zUncow…"}
 *
 * signed    the version of the entry point, its address, the numbers of the operation, its
 *           authorization (EIP-7702), its bytes, in the order of the lists below. Each is in base64
 *           for URLs, with a point between two: an address bar, a cookie and JSON take it as it is,
 *           in two thirds of the room of the hex
 *             nothing    the operation has no such field
 *             -          it has, with no bytes
 * ```
 *
 * The account is the `from` of the handle. What is read back is hashed again: an operation that is
 * not the one of its `id` is none. The calls come last, for a text that was cut to be none either:
 * no hash holds the signatures.
 */
import { Effect, Option, Result } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import type { AbiError } from "../../errors/AbiError.ts";
import { abiError } from "../../internal/abiError.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Authorization } from "../../rpc/shapes/chain/Authorization.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { EntryPoint, Version } from "../EntryPoint.ts";
import type { On, UserOperation } from "../UserOperation.ts";
import { hash } from "./hash.ts";

/** The kind of the handles of operations: the `id` of one is the hash of an operation. */
export const KIND = "erc4337";

const NUMBERS = [
  "nonce",
  "callGasLimit",
  "verificationGasLimit",
  "preVerificationGas",
  "maxFeePerGas",
  "maxPriorityFeePerGas",
  "paymasterVerificationGasLimit",
  "paymasterPostOpGasLimit",
] as const;

const AUTHORIZATION = ["address", "chainId", "nonce", "yParity", "r", "s"] as const;

const BYTES = [
  "signature",
  "factory",
  "factoryData",
  "paymaster",
  "paymasterData",
  "callData",
] as const;

const VERSIONS: ReadonlyArray<string> = ["0.6", "0.7", "0.8", "0.9"] satisfies Array<Version>;

/** What every operation has. Without one of them, a text holds none, and nothing hashes it. */
const REQUIRED = [...NUMBERS.slice(0, 6), "signature", "callData"] as ReadonlyArray<
  keyof UserOperation
>;

/** The digits of a number, the shortest. */
const digitsOf = (value: bigint | number): Hex.Hex => `0x${value.toString(16)}`;

const written = (
  value: Hex.Hex | bigint | number | undefined,
): Result.Result<string, Hex.Error> => {
  if (value === undefined) return Result.succeed("");
  const hex = typeof value === "string" ? value : digitsOf(value);
  return hex === "0x"
    ? Result.succeed("-")
    : Result.map(Hex.toBytesResult(hex), (bytes) => Base64Url.encode(bytes));
};

/** A signed operation, as the text that its handle holds. */
export const textOf = (
  operation: UserOperation,
  { version, address }: EntryPoint,
): Effect.Effect<string, AbiError> => {
  const parts = [
    address,
    ...NUMBERS.map((name) => operation[name]),
    ...AUTHORIZATION.map((name) => operation.eip7702Auth?.[name]),
    ...BYTES.map((name) => operation[name]),
  ];
  return Effect.fromResult(
    Result.mapBoth(Result.all(parts.map(written)), {
      onSuccess: (all) => [version.slice(2), ...all].join("."),
      onFailure: ({ message }) =>
        abiError("InvalidValue", `Cannot write the operation: ${message}`),
    }),
  );
};

/** What a text holds: an operation of `sender`, as far as anybody can say before it is hashed. */
const read = (text: string, sender: Address.Address): Held | undefined => {
  const [digit, ...parts] = text.split(".");
  const version = `0.${digit}` as Version;
  const all = Result.all(
    parts.map((part) =>
      part === "" || part === "-"
        ? Result.succeed(part === "" ? undefined : "0x")
        : Result.map(Base64Url.decode(part), Hex.fromBytes),
    ),
  );
  if (!VERSIONS.includes(version) || Result.isFailure(all)) return undefined;
  const fields = (all.success as ReadonlyArray<Hex.Hex | undefined>).values();
  const next = () => fields.next().value;
  const number = () => {
    const hex = next();
    return hex === undefined || hex === "0x" ? undefined : BigInt(hex);
  };
  const address = next() as Address.Address | undefined;
  const numbers = NUMBERS.map((name) => [name, number()]);
  const delegate = next() as Address.Address | undefined;
  const [chainId = 0n, nonce = 0n, yParity = 0n, r = 0n, s = 0n] = [
    number(),
    number(),
    number(),
    number(),
    number(),
  ];
  const eip7702Auth: Authorization | undefined = delegate && {
    address: delegate,
    chainId,
    nonce,
    yParity: Number(yParity),
    r: digitsOf(r),
    s: digitsOf(s),
  };
  const bytes = BYTES.map((name) => [name, next()]);
  const operation = Object.fromEntries(
    [["sender", sender], ...numbers, ["eip7702Auth", eip7702Auth], ...bytes].filter(
      ([, value]) => value !== undefined,
    ),
  ) as unknown as UserOperation;
  return address && REQUIRED.every((name) => operation[name] !== undefined)
    ? { operation, entryPoint: { version, address } }
    : undefined;
};

/** The handle of an operation, by its hash and its text. */
export const handleOf = (
  id: Hash.Hash,
  signed: string,
  from: Address.Address,
  chainId: number,
): Tx.Handle => ({ _tag: "Handle", kind: KIND, id, from, chainId, signed });

/**
 * A signed operation as `Tx.submit` gives one, before it is sent: store it with `Tx.toJson`, give it
 * to `UserOperation.send`, wait for it with `Tx.wait`. After a reload, `Tx.fromJson` reads it back,
 * and sending it again is safe: it is the same operation, which runs once.
 *
 * ```text
 * RPC       none
 * ```
 */
export const pending = (
  operation: UserOperation,
  { entryPoint, chainId }: On,
): Effect.Effect<Tx.Handle, AbiError> =>
  Effect.gen(function* () {
    const id = yield* hash(operation, { entryPoint, chainId });
    return handleOf(id, yield* textOf(operation, entryPoint), operation.sender, chainId);
  });

/** The operation that a handle holds, and the entry point it is for. */
export interface Held {
  readonly operation: UserOperation;
  readonly entryPoint: EntryPoint;
}

/** Reads the operation of a handle. There is none in the handle of another signer. */
export const heldIn = ({
  kind,
  id,
  from,
  chainId,
  signed,
}: Tx.Handle): Effect.Effect<Option.Option<Held>> => {
  const held = kind === KIND && signed !== undefined ? read(signed, from) : undefined;
  if (held === undefined) return Effect.succeedNone;
  return Effect.match(hash(held.operation, { entryPoint: held.entryPoint, chainId }), {
    onFailure: () => Option.none(),
    onSuccess: (own) => (own === id.toLowerCase() ? Option.some(held) : Option.none()),
  });
};
