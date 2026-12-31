/**
 * Coinbase Smart Wallet, on entry point 0.6.
 *
 * ```text
 * address     CREATE2 of its factory, from the owners and a number: known before it is deployed
 * owners      addresses and passkeys, each as bytes: 32 for an address, 64 for a public key
 * calls       execute for one, executeBatch for several. What a call reverts with comes out as
 *             it is, and nothing says which call it was
 * signature   (index of the owner, its signature)
 * messages    hashed once more with the address of the account, so that a signature for one
 *             account of an owner is not one for another
 * ```
 *
 * The contract is https://github.com/coinbase/smart-wallet, MIT.
 */
import { Effect, Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { array } from "../../abi/types/array.ts";
import { string } from "../../abi/types/elementary.ts";
import { address as addressType, bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import { tuple } from "../../abi/types/tuple.ts";
import * as Fn from "../../contract/Fn.ts";
import * as Bytes from "../../crypto/bytes.ts";
import * as Message from "../../crypto/Message.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import type { _ } from "../../internal/names.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import { sender } from "../../signer/local/sender.ts";
import { failed, hashed } from "../../signer/local/signs.ts";
import { Digests } from "../../signer/service.ts";
import { v06 } from "../EntryPoint.ts";
import type { Assertion, Credential } from "../Passkey.ts";
import { Passkey } from "../passkey/service.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import { inRange, isPoint, low, placesIn } from "../passkey/webauthn.ts";
import type { Gas } from "../UserOperation.ts";
import { execute } from "./execute.ts";
import { STUB } from "./stub.ts";

/** What can own the account: a key, by its address, or a passkey. */
export type CoinbaseOwner = Address.Address | Credential;

/** Which Coinbase Smart Wallet it is: its owners, its number and its version. */
export interface CoinbaseOptions {
  /**
   * Every owner the account is deployed with, in their order: each can act alone, and the
   * address depends on all of them. Default: the one that signs.
   */
  readonly owners?: ReadonlyArray<CoinbaseOwner>;
  /** Another account of the same owners. Default `0n`. */
  readonly nonce?: bigint;
  /** The version of the contract, which has a factory of its own. Default `"1.1"`. */
  readonly version?: "1" | "1.1";
  /**
   * An account that is deployed already, and the place of the owner that signs in it. For an
   * owner that was added since: the address says nothing of it. The event `AddOwner` of the
   * account says the place, as `index`.
   */
  readonly existing?: { readonly address: Address.Address; readonly ownerIndex: number };
}

/** The factory of each version, and the code its accounts run. */
const DEPLOYED = {
  "1": {
    factory: "0x0ba5ed0c6aa8c49038f819e587e2633c4a9f428a" as Address.Address,
    implementation: "000100abaad02f1cfc8bbe32bd5a564817339e72",
  },
  "1.1": {
    factory: "0xba5ed110efdba3d005bfc882d75358acbbb85842" as Address.Address,
    implementation: "00000110dcdedc9581cb5ecb8467282f2926534d",
  },
};

/** The proxy the factory deploys: Solady's, for ERC-1967. */
const proxyOf = (implementation: string): Hex.Hex =>
  `0x603d3d8160223d3973${implementation}60095155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3`;

/** The nonces with this key are for operations that run on every chain. */
const EVERY_CHAIN = 8453n;

const executeBatch = Fn.payable<[calls: _]>()("executeBatch", {
  inputs: [array(tuple([addressType, uint256, bytes]))],
});
const createAccount = Fn.payable<[owners: _, nonce: _]>()("createAccount", {
  inputs: [array(bytes), uint256],
});

/** An owner that signs: what the account reads of its signature. */
interface Owner {
  readonly name: string;
  readonly sign: (hash: Hash.Hash) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  /** A signature that is wrong, and as long as a right one. */
  readonly stub: Result.Result<Hex.Hex, { readonly message: string }>;
  readonly minimumGas?: Partial<Gas>;
  readonly missedGas?: Partial<Gas>;
}

const encoded = (types: Parameters<typeof encodeParameters>[0], values: ReadonlyArray<unknown>) =>
  // no type here is one that fails with an error of its own
  Result.map(encodeParameters(types, values), Hex.fromBytes) as Result.Result<
    Hex.Hex,
    { readonly message: string }
  >;

/**
 * An owner as the account keeps it. What can own nothing is refused, before there is an address.
 */
const ownerBytes = (owner: CoinbaseOwner): Result.Result<Hex.Hex, { readonly message: string }> => {
  if (typeof owner === "string") {
    return Result.map(
      Address.makeResult(owner),
      (address): Hex.Hex => `0x${address.slice(2).padStart(64, "0")}`,
    );
  }
  return isPoint(owner.publicKey)
    ? Result.succeed(owner.publicKey.toLowerCase() as Hex.Hex)
    : Result.fail({
        message: `The public key of the passkey ${owner.id} is no point of the P-256 curve (x then y, 64 bytes): nobody could sign for the account`,
      });
};

/** Which owner signed, and what it signed: what the account calls a `SignatureWrapper`. */
const wrapped = (ownerIndex: number, signature: Hex.Hex) =>
  encoded([tuple([uint256, bytes])], [[BigInt(ownerIndex), signature]]);

/** The hash an owner signs for a message of the account: its address and its chain are in it. */
const replaySafe = (hash: Hash.Hash, chainId: number, account: Address.Address) =>
  TypedData.digest({
    domain: { name: "Coinbase Smart Wallet", version: "1", chainId, verifyingContract: account },
    types: { CoinbaseSmartWalletMessage: [{ name: "hash", type: "bytes32" }] },
    primaryType: "CoinbaseSmartWalletMessage",
    message: { hash },
  });

/** The account of one owner that signs. */
const ownedBy = Effect.fnUntraced(function* (
  owner: Owner,
  self: CoinbaseOwner,
  { owners = [self], nonce = 0n, version = "1.1", existing }: CoinbaseOptions,
) {
  const all = yield* hashed(Result.all(owners.map(ownerBytes)));
  const own = yield* hashed(ownerBytes(self));
  if (new Set(all).size !== all.length) {
    return yield* failed(
      { _tag: "Unknown" },
      "The same owner is twice in owners: the factory deploys no such account",
    );
  }
  if (existing && !(Number.isSafeInteger(existing.ownerIndex) && existing.ownerIndex >= 0)) {
    return yield* failed(
      { _tag: "Unknown" },
      `The ownerIndex of an owner is a whole number from 0, and this one is ${existing.ownerIndex}`,
    );
  }
  const ownerIndex = existing?.ownerIndex ?? all.indexOf(own);
  if (ownerIndex === -1) {
    return yield* failed(
      { _tag: "Unauthorized" },
      `${owner.name} is not one of the owners the account is deployed with: add it to owners, or say its place in existing`,
    );
  }
  const { factory, implementation } = DEPLOYED[version];
  const salt = yield* hashed(encoded([array(bytes), uint256], [all, nonce]));
  const deployment = existing
    ? undefined
    : {
        factory,
        factoryData: yield* Effect.mapError(Fn.encodeCall(createAccount(all, nonce)), (error) =>
          failed({ _tag: "Unknown" }, error.message),
        ),
      };
  const address =
    existing?.address ??
    (yield* Effect.mapError(
      Address.fromCreate2({
        from: factory,
        salt: Hash.keccak256(Bytes.fromDigits(salt, 2)),
        initCodeHash: Hash.keccak256(Bytes.fromDigits(proxyOf(implementation), 2)),
      }),
      (error) => failed({ _tag: "Unknown" }, error.message),
    ));

  const sign = (hash: Hash.Hash) =>
    Effect.flatMap(owner.sign(hash), (signature) => hashed(wrapped(ownerIndex, signature)));
  /** The same for a hash that is not the one of an operation. */
  const signMessage = (
    digest: Result.Result<Hash.Hash, { readonly message: string }>,
    chainId: number,
  ) =>
    Effect.flatMap(
      hashed(Result.flatMap(digest, (hash) => replaySafe(hash, chainId, address))),
      sign,
    );

  const account: SmartAccount = {
    address,
    entryPoint: v06,
    ...(deployment && { deployment }),
    encodeCalls: (calls) =>
      Fn.encodeCall(
        calls.length === 1 && calls[0]
          ? execute(calls[0].to, calls[0].value, calls[0].data)
          : executeBatch(calls.map(({ to, value, data }) => [to, value, data] as const)),
      ),
    stubSignature: yield* hashed(Result.flatMap(owner.stub, (stub) => wrapped(ownerIndex, stub))),
    signUserOperation: ({ hash }) => sign(hash),
    signMessage: (message, chainId) => signMessage(Message.digest({ raw: message }), chainId),
    signTypedData: (data, chainId) => signMessage(TypedData.digest(data), chainId),
    nonceKey: (lane) => (lane < EVERY_CHAIN ? lane : lane + 1n),
    ...(owner.minimumGas && { minimumGas: owner.minimumGas }),
    ...(owner.missedGas && { missedGas: owner.missedGas }),
  };
  return account;
});

/**
 * Coinbase Smart Wallet, owned by a key: the first account of `Signer.Digests`, or `owner`. It is
 * deployed by its first operation, at an address that is known before.
 *
 * ```text
 * service   Signer.Digests: a private key or a KMS. A wallet signs no hash, and cannot own it
 * RPC       none
 * ```
 */
export const coinbase = (
  options: CoinbaseOptions & {
    /** Which account of `Signer.Digests` signs. Default: its first one. */
    readonly owner?: Address.Address;
  } = {},
): Effect.Effect<SmartAccount, SignerError, Digests> =>
  Effect.gen(function* () {
    const digests = yield* Digests;
    const address = yield* sender(digests, options.owner);
    return yield* ownedBy(
      {
        name: address,
        sign: (hash) => digests.signDigest(address, hash),
        stub: Result.succeed(STUB),
      },
      address,
      options,
    );
  });

/**
 * An estimate misses the check of a passkey: the account stops before it, at a challenge that is
 * not the one of the operation. On a chain without a precompile for the curve that check takes
 * about 350,000, and the deployment of the account 200,000 more.
 */
const PASSKEY_GAS: Partial<Gas> = { verificationGasLimit: 800_000n };

/**
 * The same check with the precompile, where it takes about 9,000. Every chain that runs Glamsterdam
 * has it (EIP-7951), and the deployment alone takes 945,000 there: more than the least above.
 */
const PRECOMPILE_GAS: Partial<Gas> = { verificationGasLimit: 15_000n };

/**
 * What the account calls a `WebAuthnAuth`: with where the type and the challenge are in the JSON.
 * A passkey, or what a page put in its place, that signed something else is said here: the account
 * would only call the signature wrong.
 */
const webAuthn = (assertion: Assertion, challenge: Hash.Hash) => {
  const { authenticatorData, clientDataJson, r, s } = assertion;
  const at = placesIn(clientDataJson, challenge);
  if (at === undefined) {
    return Result.fail({
      message: "The passkey signed something else than what it was asked to sign: ask it again",
    });
  }
  if (!inRange(assertion)) {
    return Result.fail({ message: "The passkey answered with numbers that are no signature" });
  }
  return encoded(
    [tuple([bytes, string, uint256, uint256, uint256, uint256])],
    [[authenticatorData, clientDataJson, at.challenge, at.type, r, low(s)]],
  );
};

/** An assertion as long as those of the browsers that write the most, for a challenge of zeros. */
const STUB_ASSERTION: Assertion = {
  authenticatorData: `0x${"ff".repeat(32)}0500000000`,
  clientDataJson: `{"type":"webauthn.get","challenge":"${"A".repeat(43)}","origin":"https://${"a".repeat(200)}","crossOrigin":false}`,
  r: 1n << 255n,
  s: 1n << 254n,
};

/**
 * Coinbase Smart Wallet, owned by a passkey. The person confirms each operation and each message
 * in the dialog of the browser.
 *
 * To add a second passkey, the account calls itself, signed with the first one:
 * `addOwnerPublicKey(bytes32 x, bytes32 y)`, with the two halves of the `publicKey` of the second.
 * The receipt has `AddOwner(uint256 indexed index, bytes owner)`. The second one then opens the
 * same account with `existing: { address, ownerIndex }`, where `ownerIndex` is that `index`.
 *
 * ```text
 * service   Passkey: the browser, or a test
 * RPC       none
 * ```
 */
export const coinbasePasskey = (
  credential: Credential,
  options: CoinbaseOptions = {},
): Effect.Effect<SmartAccount, SignerError, Passkey> =>
  Effect.flatMap(Passkey, (passkey) =>
    ownedBy(
      {
        name: `The passkey ${credential.id}`,
        sign: (hash) =>
          Effect.flatMap(passkey.sign(credential, hash), (assertion) =>
            hashed(webAuthn(assertion, hash)),
          ),
        stub: webAuthn(STUB_ASSERTION, `0x${"0".repeat(64)}`),
        minimumGas: PASSKEY_GAS,
        missedGas: PRECOMPILE_GAS,
      },
      credential,
      options,
    ),
  );
