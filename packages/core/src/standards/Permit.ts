/**
 * An allowance given by a signature (ERC-2612): {@link prepare} asks the token what it wants
 * signed, {@link sign} asks the user, and {@link call} is the call that gives the allowance, for
 * who sends it. Most contracts take the signature themselves: `depositWithPermit(…, v, r, s)`.
 *
 * A signature for the wrong domain, or for a token with a permit of its own, looks right to the
 * user and is refused on chain with no reason. `prepare` finds out before anyone is asked.
 */
import { Effect, Result } from "effect";
import { string } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Call from "../call/Call.ts";
import * as Fn from "../contract/Fn.ts";
import * as Bytes from "../crypto/bytes.ts";
import { fromHex, toHex } from "../crypto/signature/hex.ts";
import { digest } from "../crypto/TypedData.ts";
import { ask } from "../internal/ask.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import * as Signer from "../signer/Signer.ts";
import * as TypedData from "../signer/TypedData.ts";
import type * as Transport from "../transport/service.ts";
import * as Erc20 from "./Erc20.ts";
import * as Erc2612 from "./Erc2612.ts";
import { PermitUnsupported } from "./internal/unsupported.ts";

export { PermitUnsupported as Unsupported } from "./internal/unsupported.ts";

/** An allowance to give: how much of a token of `owner` the `spender` may move. */
export interface Allowance {
  readonly token: Address.Address;
  readonly owner: Address.Address;
  readonly spender: Address.Address;
  readonly value: bigint;
  /** The last second the signature is good for, in the time of the chain: `Call.timestamp` is now. */
  readonly deadline: bigint;
}

/** An allowance, with all the token wants signed. Plain data. */
export interface Permit extends Allowance {
  /** Each permit of an owner has the next one: signing two at once, only one is taken. */
  readonly nonce: bigint;
  /** What the token checks the signature with. */
  readonly domain: TypedData.Domain;
}

/** A permit that is signed. Plain data: a server can be given it, to pay for the transaction. */
export interface Signed extends Permit {
  readonly v: number;
  readonly r: Hex.Hex;
  readonly s: Hex.Hex;
}

/** The struct of the EIP. */
const Message = TypedData.make("Permit", {
  owner: address,
  spender: address,
  value: uint256,
  nonce: uint256,
  deadline: uint256,
});

/** The hash of that struct's type, `Permit(address owner,address spender,…)`. */
const TYPE_HASH = "0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9";

/** Not in the EIP, and nearly every token has it: a permit of another kind is known by it. */
const PERMIT_TYPEHASH = Fn.view()("PERMIT_TYPEHASH", { inputs: [], output: bytes32 });

/** Not in the EIP: the version of the domain, where the token says it. */
const version = Fn.view()("version", { inputs: [], output: string });

/** What the code of an account that is a key begins with, when it delegates to a contract (EIP-7702). */
const DELEGATED = "0xef0100";

const instead = "Give the allowance with an approval, in a transaction";

type Published = Effect.Success<Call.Of<ReturnType<typeof Erc2612.eip712Domain>>>;

/** The domain a token says it has (ERC-5267). None when it has fields EIP-712 does not define. */
const publishedBy = (said: Published): TypedData.Domain | undefined => {
  if (said.extensions.length > 0) return undefined;
  const has = (field: number) => (Number(said.fields) & (1 << field)) !== 0;
  return {
    ...(has(0) && { name: said.name }),
    ...(has(1) && { version: said.version }),
    ...(has(2) && { chainId: Number(said.chainId) }),
    ...(has(3) && { verifyingContract: said.verifyingContract }),
    ...(has(4) && { salt: said.salt }),
  };
};

/** Whether a token's `DOMAIN_SEPARATOR` is the hash of a domain, by the digest of the domain alone. */
const isOf = (separator: Hex.Hex) => {
  const expected = Hash.keccak256(Bytes.fromDigits(`1901${separator.slice(2)}`));
  return (domain: TypedData.Domain): boolean =>
    Result.getOrUndefined(
      digest({ domain: { ...domain }, types: {}, primaryType: "EIP712Domain", message: {} }),
    ) === expected;
};

/**
 * What a token wants signed for an allowance: the nonce of the owner, and the domain. The user
 * is asked nothing yet.
 *
 * ```ts
 * const permit = yield* Permit.prepare({
 *   token: USDC,
 *   owner,
 *   spender: VAULT,
 *   value: amount,
 *   deadline: (yield* Call.timestamp) + 1200n,
 * });
 * ```
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       seven reads of the token, together: one eth_call to Multicall3 with the reader that
 *           batches. nonces, DOMAIN_SEPARATOR, PERMIT_TYPEHASH, eip712Domain, name, version, and
 *           the id of the chain. A token may lack any but the first.
 *           eth_getCode of the owner, beside it
 * ```
 *
 * Few tokens say their domain, so it is looked for: the one of `eip712Domain`, then the name of
 * the token with its `version`, with "1", with "2", with none. The one whose hash is the token's
 * `DOMAIN_SEPARATOR` is right, and nothing else is taken. A token with no `DOMAIN_SEPARATOR`
 * takes the `domain` it is given here, unchecked.
 *
 * A token checks the signature of a key. An owner that is a contract is refused here, and one
 * that is a key with code of its own (EIP-7702) is not.
 */
export const prepare: (
  allowance: Allowance & {
    /** For a token whose domain cannot be found, as UNI. Checked when the token allows it. */
    readonly domain?: TypedData.Domain;
  },
) => Effect.Effect<Permit, PermitUnsupported | Transport.Error, Call.Reader | Transport.Transport> =
  Effect.fnUntraced(function* ({ domain: given, ...allowance }) {
    const { token, owner } = allowance;
    const unsupported = (reason: PermitUnsupported["reason"], why: string) =>
      new PermitUnsupported({ reason, token, message: `${why}. ${instead}` });

    const reads = Call.all(
      [
        Erc2612.nonces(owner).at(token),
        Erc2612.DOMAIN_SEPARATOR().at(token),
        PERMIT_TYPEHASH().at(token),
        Erc2612.eip712Domain().at(token),
        Erc20.name().at(token),
        version().at(token),
        Call.chainId,
      ],
      { mode: "result" },
    );
    const [answers, code] = yield* Effect.all([reads, ask(getCode(owner, "latest"))], {
      concurrency: "unbounded",
    });
    const nonce = Result.getOrUndefined(answers[0]);
    const separator = Result.getOrUndefined(answers[1]);
    const typeHash = Result.getOrUndefined(answers[2]);
    const said = Result.getOrUndefined(answers[3]);
    const name = Result.getOrUndefined(answers[4]);
    const chainId = Result.getOrUndefined(answers[6]);

    if (nonce === undefined) {
      return yield* unsupported("none", `The token ${token} has no permit: it has no nonces`);
    }
    if (typeHash !== undefined && typeHash !== TYPE_HASH) {
      return yield* unsupported(
        "other",
        `The token ${token} has a permit of its own, which is not the one of ERC-2612`,
      );
    }

    if (code !== "0x" && !code.startsWith(DELEGATED)) {
      return yield* unsupported(
        "signature",
        `The account ${owner} is a contract, and the token ${token} checks the signature of a key`,
      );
    }

    const published = said && publishedBy(said);
    const guessed = (): ReadonlyArray<TypedData.Domain> => {
      if (name === undefined || chainId === undefined) return [];
      const rest = { chainId, verifyingContract: token };
      const versions = new Set([Result.getOrElse(answers[5], () => "1"), "1", "2"]);
      return [...[...versions].map((version) => ({ name, version, ...rest })), { name, ...rest }];
    };
    const domain =
      separator === undefined
        ? (given ?? published)
        : (given ? [given] : [...(published ? [published] : []), ...guessed()]).find(
            isOf(separator),
          );
    if (domain === undefined) {
      return yield* unsupported(
        "domain",
        given
          ? `The token ${token} checks signatures with another domain than the one given`
          : `The token ${token} does not say which domain it checks signatures with, and none that is known fits: give it as domain`,
      );
    }
    return { ...allowance, nonce, domain };
  });

/** What {@link sign} signs, for a signer that is elsewhere: a phone, a server, another library. */
export const typedData = ({
  domain,
  owner,
  spender,
  value,
  nonce,
  deadline,
}: Permit): Signer.TypedData =>
  Message({ domain, message: { owner, spender, value, nonce, deadline } });

/**
 * Asks the owner to sign the permit. They see what they allow, and pay nothing.
 *
 * ```text
 * service   Signer.Signer
 * RPC       eth_signTypedData_v4 with a wallet, none with a local key
 * ```
 *
 * A token takes the 65 bytes a key gives. Any other signature, as the one of a contract that is
 * not deployed yet, fails with `"signature"`, before anything is sent.
 */
export const sign: (
  permit: Permit,
) => Effect.Effect<Signed, PermitUnsupported | Signer.Rejected | Signer.Error, Signer.Signer> =
  Effect.fnUntraced(function* (permit) {
    const { token, owner } = permit;
    const signed = fromHex(yield* Signer.signTypedData(typedData(permit), { from: owner }));
    if (Result.isFailure(signed)) {
      return yield* new PermitUnsupported({
        reason: "signature",
        token,
        message: `The account ${owner} gave a signature that is not the one of a key, which is all the token ${token} checks. ${instead}`,
      });
    }
    // written again: a signer may give an s, or a v, that no token takes
    const written = toHex(signed.success);
    return {
      ...permit,
      v: Number(`0x${written.slice(130)}`),
      r: `0x${written.slice(2, 66)}`,
      s: `0x${written.slice(66, 130)}`,
    };
  });

/**
 * The call that gives the allowance: `permit` of the token. Anyone can send it, once.
 *
 * ```ts
 * yield* Tx.send([Permit.call(signed), Vault(VAULT).deposit(amount, owner)]);
 * ```
 */
export const call = (signed: Signed): Call.Write<void> => {
  const { token, owner, spender, value, deadline, v, r, s } = signed;
  return Erc2612.permit(owner, spender, value, deadline, v, r, s).at(token);
};
