/**
 * An allowance given by a signature (ERC-2612): {@link prepare} asks the token what it wants
 * signed, {@link sign} asks the user, and {@link call} is the call that gives the allowance, for
 * who sends it. A contract with a function such as `supplyWithPermit(…, v, r, s)` takes the
 * signature itself.
 *
 * A signature for the wrong domain, or for a token with a permit of its own, looks right to the
 * user and is refused on chain with no reason. `prepare` finds out before anyone is asked, and
 * `sign` asks the token before it gives the signature back.
 */
import { Effect, Result } from "effect";
import { string } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Call from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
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
import * as Simulation from "../tx/simulate/single.ts";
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
  /**
   * The last second the signature can be sent, in seconds and in the time of the chain:
   * `Call.timestamp` is now. The allowance itself does not end.
   */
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

/** Not in the EIP: the salt of the domain, which the tokens of Curve have. */
const salt = Fn.view()("salt", { inputs: [], output: bytes32 });

/** The whole code of an account that is a key and delegates to a contract (EIP-7702). */
const DELEGATED = /^0xef0100[0-9a-f]{40}$/i;

const instead = "Give the allowance with an approval, in a transaction";

type Published = Effect.Success<Call.Of<ReturnType<typeof Erc2612.eip712Domain>>>;

/**
 * The domain a token says it has (ERC-5267), when it is its own: it names the token, and no other
 * chain than the node's. A token that names another one asks for a signature that is good there.
 * None when it has fields EIP-712 does not define.
 */
const publishedBy = (
  said: Published,
  token: Address.Address,
  chainId: number | undefined,
): TypedData.Domain | undefined => {
  const has = (field: number) => (Number(said.fields) & (1 << field)) !== 0;
  const own =
    has(3) && said.verifyingContract === token && (!has(2) || Number(said.chainId) === chainId);
  if (!own || said.extensions.length > 0) return undefined;
  return {
    ...(has(0) && { name: said.name }),
    ...(has(1) && { version: said.version }),
    ...(has(2) && { chainId: Number(said.chainId) }),
    verifyingContract: token,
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
 * RPC       eight reads, together: one eth_call to Multicall3 with the reader that batches.
 *           nonces, DOMAIN_SEPARATOR, PERMIT_TYPEHASH, eip712Domain, name, version and salt of
 *           the token, and the id of the chain. A token may lack any but the first.
 *           eth_getCode of the owner, beside it
 * ```
 *
 * Few tokens say their domain, so it is looked for: the one of `eip712Domain`, then the name of
 * the token with its `version`, with "1", with "2", with none, with its `salt`. The one whose
 * hash is the token's `DOMAIN_SEPARATOR` is right, and nothing else is taken. A token is not
 * believed when the domain it publishes names another contract, or another chain.
 *
 * A `domain` you give is your word. A token with a `DOMAIN_SEPARATOR` has to agree with it, and
 * nothing checks it for one without.
 *
 * An owner that is a contract is refused here: a permit is signed by a key. A key with code of
 * its own (EIP-7702) is not refused: {@link sign} asks the token.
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
        salt().at(token),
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
    const salted = Result.getOrUndefined(answers[6]);
    const chainId = Result.getOrUndefined(answers[7]);

    if (typeHash !== undefined && typeHash !== TYPE_HASH) {
      return yield* unsupported(
        "other",
        `The token ${token} has a permit of its own, which is not the one of ERC-2612`,
      );
    }
    if (nonce === undefined) {
      return yield* unsupported(
        "none",
        `The token ${token} has no \`nonces\`, which is what \`Permit\` reads`,
      );
    }
    // the nonces of a vote, say: they are no sign of a permit
    if (separator === undefined && typeHash === undefined) {
      return yield* unsupported(
        "none",
        `The token ${token} has no permit: it has no \`DOMAIN_SEPARATOR\`, and no \`PERMIT_TYPEHASH\``,
      );
    }

    if (code !== "0x" && !DELEGATED.test(code)) {
      return yield* unsupported(
        "signature",
        `The account ${owner} is a contract, and the token ${token} checks the signature of a key`,
      );
    }

    const published = said && publishedBy(said, token, chainId);
    const guessed = (): ReadonlyArray<TypedData.Domain> => {
      if (name === undefined || chainId === undefined) return [];
      const rest = { chainId, verifyingContract: token };
      const version = Result.getOrElse(answers[5], () => "1");
      return [
        ...[...new Set([version, "1", "2"])].map((version) => ({ name, version, ...rest })),
        { name, ...rest },
        ...(salted ? [{ name, version, ...rest, salt: salted }] : []),
      ];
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
 * What the token says of a signature: why it refuses it, or nothing when it takes it. Nothing
 * either when the node does not answer: the user signed, and what was not checked refuses nothing.
 */
const refusedBy = (signed: Signed) =>
  Effect.gen(function* () {
    const permit = call(signed);
    const { outcomes } = yield* Simulation.run(yield* Call.encode(permit), {
      from: signed.owner,
      block: "latest",
      stateOverride: undefined,
    });
    const refusal = outcomes.find(({ success }) => !success);
    return refusal && Err.decode(Err.of([permit]), refusal.data).message;
  }).pipe(Effect.orElseSucceed(() => undefined));

/**
 * Asks the owner to sign the permit, then the token whether it takes the signature. The owner
 * sees what they allow, and pays nothing. Nothing is sent.
 *
 * ```text
 * service   Signer.Signer, Transport
 * RPC       eth_signTypedData_v4 with a wallet, none with a local key.
 *           eth_call of permit, with the signature
 * ```
 *
 * Fails with `"signature"` when the token refuses it, and says why in the words of the token.
 * Some tokens, USDC among them, ask the code of an account that has some (EIP-7702) in place of
 * its key. A smart account that is not deployed yet signs with bytes that are not those of a key.
 *
 * When the node does not answer the `eth_call`, the signature is given back unchecked.
 */
export const sign: (
  permit: Permit,
) => Effect.Effect<
  Signed,
  PermitUnsupported | Signer.Rejected | Signer.Error,
  Signer.Signer | Transport.Transport
> = Effect.fnUntraced(function* (permit) {
  const { token, owner } = permit;
  const refused = (why: string) =>
    new PermitUnsupported({ reason: "signature", token, message: `${why}. ${instead}` });

  const signature = yield* Signer.signTypedData(typedData(permit), { from: owner });
  const read = fromHex(signature);
  if (Result.isFailure(read)) {
    const bytes = signature.length / 2 - 1;
    return yield* refused(
      `The account ${owner} gave a signature ${bytes === 65 ? "that is not the one of a key" : `of ${bytes} bytes`}, and the token ${token} takes the 65 bytes of a key`,
    );
  }
  // written again: a signer may give an s, or a v, that no token takes
  const written = toHex(read.success);
  const signed: Signed = {
    ...permit,
    v: Number(`0x${written.slice(130)}`),
    r: `0x${written.slice(2, 66)}`,
    s: `0x${written.slice(66, 130)}`,
  };
  const why = yield* refusedBy(signed);
  if (why !== undefined) {
    return yield* refused(`The token ${token} refuses the signature of ${owner}: ${why}`);
  }
  return signed;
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
