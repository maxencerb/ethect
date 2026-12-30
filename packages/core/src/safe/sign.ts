/**
 * An owner of a Safe signs: a transaction of it, or a message as the Safe.
 *
 * ```text
 * the hash        computed from the fields: one that was given is compared, and never signed
 * what it does    a refund is refused unless it was said to be right, and so are calls run by a
 *                 contract the chain does not have
 * the owner       the first account of the signer that owns the Safe, or the one named
 * its nonce       not used yet: nobody is asked to sign what can never run
 * eth_getCode     of that account. A contract gives a signature a Safe before 1.5.0 cannot check
 * signTypedData   asked of the signer
 * the signature   recovered to the account, or asked of the contract: another one goes nowhere
 * ```
 */
import { Effect } from "effect";
import { saysHowToDeploy } from "../crypto/signature/erc6492.ts";
import { isDelegated } from "../delegation/code.ts";
import { ask } from "../internal/ask.ts";
import { SafeError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import { Signer } from "../signer/service.ts";
import type { TypedData } from "../signer/Signer.ts";
import type * as Transport from "../transport/service.ts";
import { type TransportUnknownChain } from "../transport/unknownChain.ts";
import { isLegacy, onItsChain, type Reads, type Standing, standing } from "./account.ts";
import { bytesOf, typedData } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import { byKey, valid } from "./signatures.ts";
import { agreed } from "./refund.ts";
import { canRun, checked, sinceNow, used } from "./transaction.ts";

/** The account that acts as an owner: the one named, or the first of these that is one. */
export const ownerAmong = (
  safe: Address.Address,
  owners: ReadonlyArray<Address.Address>,
  accounts: ReadonlyArray<Address.Address>,
  named: Address.Address | undefined,
): Effect.Effect<Address.Address, SafeError> => {
  const held = named === undefined ? accounts : accounts.filter((account) => account === named);
  const owner = held.find((account) => owners.includes(account));
  return owner === undefined
    ? Effect.fail(
        new SafeError({
          reason: { _tag: "NotAnOwner" },
          message: `The signer holds no owner of ${safe}: it holds ${accounts.join(", ") || "no account"}, and the owners are ${owners.join(", ")}`,
        }),
      )
    : Effect.succeed(owner);
};

/** What is signed: the typed data the owner is shown, and the bytes whose hash it signs. */
interface Signed {
  readonly data: TypedData;
  readonly bytes: Hex.Hex;
}

/** The signature of an owner, as the contract of the Safe takes it. */
export const signedBy: (
  signer: Signer["Service"],
  owner: Address.Address,
  version: string,
  signed: Signed,
) => Effect.Effect<
  Safe.Confirmation,
  SafeError | SignerRejected | SignerError | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (signer, owner, version, { data, bytes }) {
  const code = yield* ask(getCode(owner, "latest"));
  const contract = code !== "0x" && !isDelegated(code);
  const because = (message: string) => new SafeError({ reason: { _tag: "Contract" }, message });
  const onChain = () =>
    because(
      `${owner} is a contract, and a Safe of version ${version} takes no signature that ${owner} makes out of the chain: have it approve on chain, with Safe.Contract(safe).approveHash(safeTxHash)`,
    );
  // asked before the owner is: its own owners may take days to sign for nothing
  if (contract && isLegacy(version)) return yield* onChain();
  const signature = yield* signer.signTypedData(owner, data);
  // only now does an address without code say that it is no key
  if (code === "0x" && saysHowToDeploy(signature)) {
    return yield* isLegacy(version)
      ? onChain()
      : because(
          `${owner} is a smart account that is not deployed yet, and a Safe asks the account itself about its signature: send a transaction with it first, then sign again`,
        );
  }
  const own = byKey(bytes, { owner, signature });
  if (own !== undefined) return own;
  const [confirmation] = contract
    ? yield* valid(bytes, [{ owner, signature, contract: true }], false)
    : [];
  return (
    confirmation ??
    (yield* new SafeError({
      reason: { _tag: "Signature" },
      message: `The signer answered for ${owner} with a signature that is not its own: it goes nowhere`,
    }))
  );
});

/**
 * A transaction with the signature of an owner added. One that this owner signed is as it was: what
 * is said to be their signature is checked first, and one that is not theirs gives its place.
 */
export const signedAs: (
  signer: Signer["Service"],
  transaction: Safe.Transaction,
  standing: Standing,
  named: Address.Address | undefined,
) => Effect.Effect<
  Safe.Transaction,
  SafeError | SignerRejected | SignerError | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (signer, transaction, standing, named) {
  const accounts = yield* signer.accounts;
  const owner = yield* ownerAmong(transaction.safe, standing.owners, accounts, named);
  const { confirmations } = transaction;
  const bytes = yield* Effect.fromResult(bytesOf(transaction));
  const own = confirmations.filter((confirmation) => confirmation.owner === owner);
  if ((yield* valid(bytes, own, isLegacy(standing.version))).length > 0) return transaction;
  if (transaction.fields.nonce < standing.nonce) return yield* used(transaction);
  const others = confirmations.filter((confirmation) => confirmation.owner !== owner);
  const data = typedData(transaction);
  const confirmation = yield* signedBy(signer, owner, standing.version, { data, bytes });
  return { ...transaction, confirmations: [...others, confirmation] };
});

/** Signs a transaction as an owner. */
export const sign: (
  transaction: Safe.Transaction,
  options?: { readonly owner?: Address.Address; readonly refund?: boolean },
) => Effect.Effect<
  Safe.Transaction,
  SafeError | SignerRejected | SignerError | TransportUnknownChain | Transport.Error,
  Signer | Reads
> = Effect.fnUntraced(function* (given, options) {
  const transaction = yield* checked(given);
  yield* agreed(transaction, options?.refund);
  yield* onItsChain(transaction);
  yield* canRun(transaction);
  const now = yield* standing(transaction.safe);
  return yield* signedAs(yield* Signer, sinceNow(transaction, now), now, options?.owner);
});
