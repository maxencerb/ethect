/**
 * Signatures that are good for one smart account alone (ERC-7739, a draft).
 *
 * One key can own several accounts, and the hash that an app gives to `isValidSignature` does not say
 * which one is meant: a signature for one would be good for the others. So the key signs what the app
 * asked for inside a struct that names the account:
 *
 * ```text
 * a message    PersonalSign(bytes prefixed), for the domain of the account
 *              signature   the key's, as it is
 * typed data   TypedDataSign(Mail contents, the five fields of the domain of the account), for the
 *              domain of the app: a wallet shows the message, and which account it is for
 *              signature   the key's ‖ separator of the app ‖ hash of the contents ‖ their type ‖
 *                          its length, in 2 bytes
 * ```
 */
import { Effect, Result } from "effect";
import { TypedDataError } from "../../crypto/errors.ts";
import * as Message from "../../crypto/Message.ts";
import { digest, structHash, typeOf } from "../../crypto/TypedData.ts";
import { domainType } from "../../crypto/typedData/types.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import { sender } from "../../signer/local/sender.ts";
import { hashed } from "../../signer/local/signs.ts";
import type { Signer, TypedData } from "../../signer/service.ts";
import type { Domain } from "../../signer/TypedData.ts";

/** Which account of the signer signs. */
export interface NestedOptions {
  /** The owner of the smart account. Default: the first account of the signer. */
  readonly owner?: Address.Address | undefined;
}

/** How an account signs that checks nested signatures: two members of a `SmartAccount`. */
export interface Nested {
  /** What `isValidSignature` of the account accepts for a message, given as its bytes. */
  readonly signMessage: (message: Hex.Hex) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  /** What `isValidSignature` of the account accepts for typed data. */
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
}

type Made<A> = Result.Result<A, TypedDataError>;

const refuse = (tag: TypedDataError["reason"]["_tag"], message: string) =>
  Result.fail(new TypedDataError({ reason: { _tag: tag }, message }));

/** The domain of an account. Without its address, a signature would be good for other accounts. */
const named = (account: Domain): Made<Domain & { readonly verifyingContract: Address.Address }> => {
  const { verifyingContract } = account;
  return verifyingContract === undefined
    ? refuse(
        "InvalidDomain",
        "The domain of the account has no verifyingContract: a signature would not say which account it is for",
      )
    : Result.succeed({ ...account, verifyingContract });
};

const personalSign = (account: Domain, message: Hex.Hex): Made<TypedData> =>
  Result.gen(function* () {
    const domain = yield* named(account);
    const prefixed = yield* Result.mapError(
      Message.prefixed({ raw: message }),
      (error) => new TypedDataError({ reason: { _tag: "InvalidValue" }, message: error.message }),
    );
    return {
      domain: { ...domain },
      types: { PersonalSign: [{ name: "prefixed", type: "bytes" }] },
      primaryType: "PersonalSign",
      message: { prefixed: Hex.fromBytes(prefixed) },
    };
  });

/** The struct that holds what an app asks for, with the account it is asked of. */
const WRAPPER = "TypedDataSign";
const ZERO = `0x${"00".repeat(32)}`;

/** The most bytes the type of the contents can have: their number is written in two. */
const MOST = 0xffff;

/** What the key signs for typed data, and what goes after its signature. */
const typedDataSign = (
  account: Domain,
  data: TypedData,
): Made<{ readonly data: TypedData; readonly after: Hex.Hex }> =>
  Result.gen(function* () {
    const {
      verifyingContract,
      name = "",
      version = "",
      chainId = 0,
      salt = ZERO,
    } = yield* named(account);
    // whatever cannot be hashed is refused here, as it is for a signature of a key
    yield* digest(data);
    const { domain, message, primaryType, types: given } = data;
    if (/^[a-z]/.test(primaryType) || primaryType === "EIP712Domain") {
      return yield* refuse(
        "InvalidDefinition",
        `No account takes a nested signature of ${primaryType}: its struct has to begin with a capital letter, and hold more than a domain`,
      );
    }
    if (Object.hasOwn(given, WRAPPER)) {
      return yield* refuse(
        "InvalidDefinition",
        `The types declare ${WRAPPER}, which is the struct that a nested signature is put in`,
      );
    }
    const types = {
      ...given,
      [WRAPPER]: [
        { name: "contents", type: primaryType },
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
        { name: "salt", type: "bytes32" },
      ],
    };
    // the struct and those it uses, in the order they have after the wrapper
    const whole = yield* typeOf(types, WRAPPER);
    const type = whole.slice(whole.indexOf(")") + 1);
    // the name of the struct goes last when another one comes before it
    const described = Hex.fromUtf8(
      type.startsWith(`${primaryType}(`) ? type : `${type}${primaryType}`,
    );
    const size = Hex.size(described);
    if (size > MOST) {
      return yield* refuse(
        "InvalidDefinition",
        `The type of ${primaryType} takes ${size} bytes, and a nested signature has room for ${MOST}`,
      );
    }
    const separator = yield* structHash(
      { EIP712Domain: domainType(domain), ...given },
      "EIP712Domain",
      domain,
    );
    const contents = yield* structHash(given, primaryType, message);
    return {
      data: {
        domain,
        types,
        primaryType: WRAPPER,
        message: { contents: message, name, version, chainId, verifyingContract, salt },
      },
      after: Hex.concat([
        separator,
        contents,
        described,
        `0x${size.toString(16).padStart(4, "0")}`,
      ]),
    };
  });

/**
 * Signs for a smart account that checks nested signatures (ERC-7739), as those made with Solady do.
 * `signer` holds a key that owns the account, and `domain` is the one the account publishes:
 *
 * ```ts
 * const signer = yield* Signer.Signer;
 * const domain = yield* TypedData.domainOf(account);
 * const { signTypedData } = SmartAccount.nested(signer, domain);
 * const signature = yield* signTypedData(Order({ domain: exchange, message }));
 * ```
 *
 * They are the two members of a `SmartAccount` that sign, for an account written by hand. The
 * signature is good for this account alone, whatever else the key owns. Typed data whose struct has a
 * name that begins with a small letter is refused before anybody signs: the account would refuse it.
 *
 * ```text
 * service   none: the signer is given
 * RPC       none
 * ```
 */
export const nested = (
  signer: Signer["Service"],
  domain: Domain,
  { owner }: NestedOptions = {},
): Nested => {
  const signed = (data: TypedData) =>
    Effect.flatMap(sender(signer, owner), (from) => signer.signTypedData(from, data));
  return {
    signMessage: (message) =>
      Effect.suspend(() => Effect.flatMap(hashed(personalSign(domain, message)), signed)),
    signTypedData: (data) =>
      Effect.suspend(() =>
        Effect.flatMap(hashed(typedDataSign(domain, data)), ({ data, after }) =>
          Effect.map(signed(data), (signature) => Hex.concat([signature, after])),
        ),
      ),
  };
};

/**
 * The hash that the owner of an account signs for a message, given as its bytes (ERC-7739). `domain`
 * is the one of the account. For a check of your own: {@link nested} signs it.
 *
 * ```text
 * service   none: it is arithmetic
 * RPC       none
 * ```
 */
export const hashNestedMessage = (
  domain: Domain,
  message: Hex.Hex,
): Effect.Effect<Hash.Hash, TypedDataError> =>
  Effect.suspend(() => Effect.fromResult(Result.flatMap(personalSign(domain, message), digest)));

/**
 * The hash that the owner of an account signs for typed data (ERC-7739). `domain` is the one of the
 * account, and that of the app is in `data`. For a check of your own: {@link nested} signs it.
 *
 * ```text
 * service   none: it is arithmetic
 * RPC       none
 * ```
 */
export const hashNestedTypedData = (
  domain: Domain,
  data: TypedData,
): Effect.Effect<Hash.Hash, TypedDataError> =>
  Effect.suspend(() =>
    Effect.fromResult(Result.flatMap(typedDataSign(domain, data), ({ data }) => digest(data))),
  );
