/**
 * Signatures, checked: who signed a message, typed data or a digest, and
 * whether an account did.
 *
 * - `recover*` gives the address whose key signed. It is arithmetic: no node
 *   and no service.
 * - `verify*` says whether an account signed. An account can be a contract,
 *   which has no key and says itself what it signed: that takes a node.
 *
 * `hash*` gives the digest a signer signs, for a contract that checks it or a signer of one's own.
 *
 * A signature is what a signer gives, 65 bytes of hex, or the `r`, `s` and
 * `yParity` it is made of.
 */
import { Effect, Predicate, Result } from "effect";
import * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type * as Signer from "../signer/Signer.ts";
import type * as Transport from "../transport/Transport.ts";
import * as Signed from "./authorization.ts";
import * as Bytes from "./bytes.ts";
import type { SignatureError } from "./errors.ts";
import * as Message from "./Message.ts";
import * as Secp256k1 from "./Secp256k1.ts";
import * as Der from "./signature/der.ts";
import { saysHowToDeploy, takenApart } from "./signature/erc6492.ts";
import { delegating } from "./signature/erc8010.ts";
import * as Written from "./signature/hex.ts";
import { recoverable } from "./signature/recoverable.ts";
import * as Validator from "./signature/validator.ts";
import * as TypedData from "./TypedData.ts";

export { SignatureError as Error } from "./errors.ts";

/** A signature: two numbers, and which of the two keys that fit them signed. */
export interface Signature {
  readonly r: bigint;
  readonly s: bigint;
  /** The parity of the `y` of the point that signed: what a transaction carries, and `v - 27`. */
  readonly yParity: 0 | 1;
}

/** The 65 bytes of a signature, `r ‖ s ‖ v`, with `v` as 27 or 28: what a signer gives. */
export const toHex = (signature: Signature): Hex.Hex => Written.toHex(signature);

/** {@link fromHex} as a `Result`, for code that is not inside an `Effect`. */
export const fromHexResult = (signature: Hex.Hex): Result.Result<Signature, SignatureError> =>
  Written.fromHex(signature);

/**
 * Reads the 65 bytes of a signature, `r ‖ s ‖ v`, with `v` as 0, 1, 27 or 28.
 * An `s` in the upper half of the order is flipped with its parity: it is the
 * same signature, written the way a node takes it.
 */
export const fromHex = (signature: Hex.Hex): Effect.Effect<Signature, SignatureError> =>
  Effect.fromResult(fromHexResult(signature));

/**
 * The 64 bytes of a compact signature (EIP-2098): `r`, then `s` with the parity in its first bit.
 * What a contract takes as `(bytes32 r, bytes32 vs)`.
 */
export const toCompact = (signature: Signature): Hex.Hex => Written.toCompact(signature);

/** {@link fromCompact} as a `Result`, for code that is not inside an `Effect`. */
export const fromCompactResult = (compact: Hex.Hex): Result.Result<Signature, SignatureError> =>
  Written.fromCompact(compact);

/**
 * Reads the 64 bytes of a compact signature (EIP-2098). It is asked for by its name: 64 bytes
 * can also be `r ‖ s`, with no parity, and nothing in them tells the two apart.
 */
export const fromCompact = (compact: Hex.Hex): Effect.Effect<Signature, SignatureError> =>
  Effect.fromResult(fromCompactResult(compact));

/** {@link fromDer} as a `Result`, for code that is not inside an `Effect`. */
export const fromDerResult = (der: Hex.Hex | Uint8Array): Result.Result<Hex.Hex, SignatureError> =>
  Der.fromDer(der);

/**
 * Reads a signature in DER, the form a KMS answers in, and gives the 64 bytes `r ‖ s` that
 * `Signer.fromSign` takes. DER has no parity: `Signer.fromSign` and `verify*` find it, and
 * `recover*` cannot. An `s` in the upper half of the order stays as it is.
 */
export const fromDer = (der: Hex.Hex | Uint8Array): Effect.Effect<Hex.Hex, SignatureError> =>
  Effect.suspend(() => Effect.fromResult(fromDerResult(der)));

/**
 * What {@link unwrap} gives: the signature of the account, and what makes the account ready when the
 * bytes say it.
 */
export type Unwrapped =
  | {
      /** The contract to call, so that the account is there (ERC-6492). */
      readonly factory: Address.Address;
      /** What to call it with. */
      readonly factoryData: Hex.Hex;
      readonly authorization?: undefined;
      readonly to?: undefined;
      readonly data?: undefined;
      /** What the account takes once it is ready: the signature to give to a contract. */
      readonly signature: Hex.Hex;
    }
  | {
      /** What gives the account its code (ERC-8010), for the `authorizationList` of a transaction. */
      readonly authorization: Authorization.Authorization;
      /**
       * The call that makes the account ready once it has that code: with no `data`, it needs none.
       * With `data`, the zero address stands for the account itself.
       */
      readonly to: Address.Address;
      readonly data: Hex.Hex;
      readonly factory?: undefined;
      readonly factoryData?: undefined;
      readonly signature: Hex.Hex;
    }
  | {
      readonly factory?: undefined;
      readonly factoryData?: undefined;
      readonly authorization?: undefined;
      readonly to?: undefined;
      readonly data?: undefined;
      readonly signature: Hex.Hex;
    };

/**
 * Takes apart the signature of an account that is not ready yet: one that is not deployed (ERC-6492),
 * or that has not delegated yet (ERC-8010, a draft). A contract asks the account by ERC-1271, and
 * refuses the whole: make the account ready, then give the contract the `signature` inside.
 *
 * ```ts
 * const { factory, factoryData, signature } = Signature.unwrap(signed);
 * const { authorization, to, data } = Signature.unwrap(signed);
 * ```
 *
 * ```text
 * service   none: it is arithmetic
 * RPC       none
 * ```
 *
 * Any other signature is given back as it is, without a `factory` or an `authorization`. So are bytes
 * that end as such a signature and hold none. {@link verify} refuses those.
 *
 * Whoever sent the signature chose these calls. Never send one from an account of yours before you
 * compared `factory`, or `to`, with an address you know. `verify` runs it in an `eth_call` alone.
 */
export const unwrap = (signature: Hex.Hex): Unwrapped =>
  delegating(signature) ??
  (saysHowToDeploy(signature) ? takenApart(signature) : undefined) ?? { signature };

const messageDigest = (message: string | { readonly raw: Hex.Hex }) =>
  Result.mapError(Message.digest(message), Written.unsigned);

const typedDataDigest = (data: Signer.TypedData) =>
  Result.mapError(TypedData.digest(data), Written.unsigned);

/**
 * The digest of a message as `Signer.signMessage` and `personal_sign` sign it (EIP-191): a text
 * as its UTF-8 bytes, `raw` as those bytes.
 */
export const hashMessage = (
  message: string | { readonly raw: Hex.Hex },
): Effect.Effect<Hash.Hash, SignatureError> => Effect.fromResult(messageDigest(message));

/**
 * The digest of typed data as `Signer.signTypedData` and `eth_signTypedData_v4` sign it (EIP-712).
 */
export const hashTypedData = (data: Signer.TypedData): Effect.Effect<Hash.Hash, SignatureError> =>
  Effect.fromResult(typedDataDigest(data));

/** The parts of a signature given in either form. */
const partsOf = (signature: Hex.Hex | Signature): Result.Result<Signature, SignatureError> =>
  Predicate.isString(signature) ? fromHexResult(signature) : Result.succeed(signature);

/** {@link recover} as a `Result`. */
export const recoverResult = (
  digest: Hash.Hash,
  signature: Hex.Hex | Signature,
): Result.Result<Address.Address, SignatureError> =>
  Result.flatMap(partsOf(signature), (signature) =>
    Result.mapError(Secp256k1.recover(digest, signature), Written.unsigned),
  );

/**
 * The address whose key signed a digest: any 32 bytes, hashed the way the
 * signer hashed them. No node is asked.
 */
export const recover = (
  digest: Hash.Hash,
  signature: Hex.Hex | Signature,
): Effect.Effect<Address.Address, SignatureError> =>
  Effect.fromResult(recoverResult(digest, signature));

/** {@link recoverPublicKey} as a `Result`. */
export const recoverPublicKeyResult = (
  digest: Hash.Hash,
  signature: Hex.Hex | Signature,
): Result.Result<Hex.Hex, SignatureError> =>
  Result.flatMap(partsOf(signature), (signature) =>
    Result.mapBoth(Secp256k1.recoverPublicKey(digest, signature), {
      onFailure: Written.unsigned,
      onSuccess: Hex.fromBytes,
    }),
  );

/**
 * The public key that signed a digest, to encrypt for an account or to register its key: 65 bytes,
 * uncompressed, `04` then the two coordinates. A chain knows the address of an account alone, which
 * is the end of the hash of its coordinates. It takes one signature with its parity to know the key.
 *
 * ```ts
 * const publicKey = yield* Signature.recoverPublicKey(digest, signature);
 * ```
 *
 * ```text
 * service   none: it is arithmetic
 * RPC       none
 * ```
 *
 * A signature of another digest can give a key too. Compare the address of the account with what
 * {@link recover} gives before you trust the key.
 */
export const recoverPublicKey = (
  digest: Hash.Hash,
  signature: Hex.Hex | Signature,
): Effect.Effect<Hex.Hex, SignatureError> =>
  Effect.fromResult(recoverPublicKeyResult(digest, signature));

/** {@link recoverMessage} as a `Result`. */
export const recoverMessageResult = (
  message: string | { readonly raw: Hex.Hex },
  signature: Hex.Hex | Signature,
): Result.Result<Address.Address, SignatureError> =>
  Result.flatMap(messageDigest(message), (digest) => recoverResult(digest, signature));

/**
 * The address whose key signed a message, as `Signer.signMessage` and
 * `personal_sign` sign it (EIP-191): a text as its UTF-8 bytes, `raw` as those
 * bytes. No node is asked.
 */
export const recoverMessage = (
  message: string | { readonly raw: Hex.Hex },
  signature: Hex.Hex | Signature,
): Effect.Effect<Address.Address, SignatureError> =>
  Effect.fromResult(recoverMessageResult(message, signature));

/** {@link recoverTypedData} as a `Result`. */
export const recoverTypedDataResult = (
  data: Signer.TypedData,
  signature: Hex.Hex | Signature,
): Result.Result<Address.Address, SignatureError> =>
  Result.flatMap(typedDataDigest(data), (digest) => recoverResult(digest, signature));

/**
 * The address whose key signed typed data, as `Signer.signTypedData` and
 * `eth_signTypedData_v4` sign it (EIP-712). No node is asked.
 */
export const recoverTypedData = (
  data: Signer.TypedData,
  signature: Hex.Hex | Signature,
): Effect.Effect<Address.Address, SignatureError> =>
  Effect.fromResult(recoverTypedDataResult(data, signature));

/** {@link recoverAuthorization} as a `Result`. */
export const recoverAuthorizationResult = (
  authorization: Authorization.Authorization,
): Result.Result<Address.Address, SignatureError> => Signed.recover(authorization);

/**
 * The account that signed an EIP-7702 authorization, as `Signer.signAuthorization` signs it. A
 * signature a chain refuses for how it is written is signed by nobody. No node is asked:
 * `Delegation.check` says whether a chain would apply it.
 */
export const recoverAuthorization = (
  authorization: Authorization.Authorization,
): Effect.Effect<Address.Address, SignatureError> =>
  Effect.fromResult(recoverAuthorizationResult(authorization));

/**
 * Whether `address` signed the digest, when there is one.
 *
 * A signature that recovers to the address is its own, and nothing is asked.
 * Any other may be that of a contract, which the node is asked. What cannot be
 * asked is signed by nobody: no digest, no account, bytes that are not bytes.
 */
const signedBy = (
  address: Address.Address,
  digest: Result.Result<Hash.Hash, unknown>,
  signature: Hex.Hex | Signature,
): Effect.Effect<boolean, Transport.Error, Transport.Transport> => {
  // No key and no contract is the zero address, which is what a failed recovery gives on chain.
  if (Result.isFailure(digest) || !Address.isAddress(address) || address === Address.zero) {
    return Effect.succeed(false);
  }
  const account = address.toLowerCase() as Address.Address;
  const bytes = Predicate.isString(signature) ? signature : Written.toHex(signature);
  if (Result.isSuccess(recoverable(bytes, digest.success, account))) return Effect.succeed(true);
  const askable =
    Hex.isHex(bytes) && bytes.length % 2 === 0 && Bytes.sized(digest.success, 32) !== undefined;
  return askable ? Validator.ask(account, digest.success, bytes) : Effect.succeed(false);
};

/**
 * Whether an account signed a digest, be it a key or a smart contract wallet,
 * deployed (ERC-1271) or not yet (ERC-6492). For a contract it asks the node.
 *
 * - The signature recovers to the address: `true`, and no request.
 * - Otherwise one `eth_call` with no `to`, which runs the validator of
 *   ERC-6492 on the account, the digest and the signature.
 * - A signature that says how to deploy its account (ERC-6492) holds a call its
 *   sender chose. It is made only when there is no code at the address: a
 *   deployed account is asked as it is, with the signature alone.
 * - A signature that carries the delegation of its account (ERC-8010, a draft)
 *   is held to the same rule. An account with no code has the code it signed
 *   for, and the call of the sender, for the length of the `eth_call`.
 * - A signature of less than 32 bytes is asked of the account itself. An empty
 *   one is what a Safe has for a message its owners signed on chain.
 *
 * A signature that is malformed, or that the account refuses, is `false`: it
 * is the answer. So is an account that crashes. A node that does not answer
 * or gives no answer about the signature is a failure.
 *
 * It needs the transport alone, and asks the node itself: its `eth_call` goes
 * out on its own, and no reader is used, so `Transport.bare` is enough. It is
 * asked at the block piped with `Call.block`, or the latest.
 *
 * ```text
 * service   Transport
 * RPC       none when the signature recovers to the address, else one eth_call
 *           with no `to`, at the block piped with Call.block or "latest". It is to
 *           the account for less than 32 bytes. When the signature says how to deploy
 *           the account, or carries its delegation, eth_getCode comes first, and the call is
 *           to an account that is there.
 *           A call to the account that ends in an error that is no revert: one eth_call more,
 *           which says whether the account crashed
 * ```
 */
export const verify = (claim: {
  readonly address: Address.Address;
  readonly digest: Hash.Hash;
  readonly signature: Hex.Hex | Signature;
}): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  signedBy(claim.address, Result.succeed(claim.digest), claim.signature);

/**
 * Whether an account signed a message, as `Signer.signMessage` signs it: a key,
 * or a smart contract wallet (ERC-1271, ERC-6492), for which it asks the node. As
 * {@link verify}, it needs the transport alone and asks the node itself, with
 * no reader, at the block piped with `Call.block`.
 */
export const verifyMessage = (claim: {
  readonly address: Address.Address;
  readonly message: string | { readonly raw: Hex.Hex };
  readonly signature: Hex.Hex | Signature;
}): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  signedBy(claim.address, Message.digest(claim.message), claim.signature);

/**
 * Whether an account signed typed data, as `Signer.signTypedData` signs it: a
 * key, or a smart contract wallet (ERC-1271, ERC-6492), for which it asks the node. As
 * {@link verify}, it needs the transport alone and asks the node itself, with
 * no reader, at the block piped with `Call.block`.
 */
export const verifyTypedData = (claim: {
  readonly address: Address.Address;
  readonly data: Signer.TypedData;
  readonly signature: Hex.Hex | Signature;
}): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  signedBy(claim.address, TypedData.digest(claim.data), claim.signature);
