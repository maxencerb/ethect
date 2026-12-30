/**
 * The signatures of the owners of a Safe: read, checked, and written one after the other as its
 * contract takes them.
 *
 * ```text
 * a key                65 bytes: r ‖ s ‖ v, v 27 or 28. 31 or 32 for one made by personal_sign
 * a contract           its address ‖ where its bytes start ‖ 0, then at the end: length ‖ bytes
 * an approval          the address of the owner ‖ 0 ‖ 1: a hash approved on chain, or the
 *                      owner is who sends the transaction
 *
 * sorted by owner, lowest first: the contract refuses any other order, and an owner twice
 * ```
 */
import { Effect, Result } from "effect";
import { unpiped } from "../call/read.ts";
import * as Bytes from "../crypto/bytes.ts";
import * as Message from "../crypto/Message.ts";
import * as Signature from "../crypto/Signature.ts";
import * as Account from "../crypto/signature/account.ts";
import { padded } from "../crypto/signature/account.ts";
import { SafeError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { bytesOf, hashOf } from "./hash.ts";
import type * as Safe from "./Safe.ts";

const invalid = (message: string) => new SafeError({ reason: { _tag: "Signature" }, message });

/** What `personal_sign` adds to `v` for the contract to know its signatures: 4. */
const PERSONAL = 4;

/**
 * The owner whose key made a signature of what `bytes` hashes to, and the signature as the contract
 * takes it.
 */
const ofKey = (
  bytes: Hex.Hex,
  signature: Hex.Hex,
): Result.Result<{ readonly owner: Address.Address; readonly signature: Hex.Hex }, unknown> => {
  const hash = hashOf(bytes);
  const v = Number(`0x${signature.slice(130)}`);
  const personal = signature.length === 132 && v > 30;
  const plain = personal
    ? (`${signature.slice(0, 130)}${(v - PERSONAL).toString(16)}` as Hex.Hex)
    : signature;
  return Result.flatMap(personal ? Message.digest({ raw: hash }) : Result.succeed(hash), (digest) =>
    Result.flatMap(Signature.fromHexResult(plain), (read) =>
      Result.map(Signature.recoverResult(digest, read), (owner) => ({
        owner,
        signature: personal ? signature : Signature.toHex(read),
      })),
    ),
  );
};

/** The signature of a key as a confirmation of its owner, or `undefined` when it is of another. */
export const byKey = (
  bytes: Hex.Hex,
  { owner, signature }: Safe.Confirmation,
): Safe.Confirmation | undefined => {
  const made = Result.getOrUndefined(ofKey(bytes, signature));
  return made?.owner === owner ? { owner, signature: made.signature } : undefined;
};

/**
 * Fails when a signature is not of the key of the owner it names. That of a contract is left to
 * the contract, which says it on the chain.
 */
export const ofOwners = (transaction: Safe.Transaction): Result.Result<void, SafeError> =>
  Result.flatMap(bytesOf(transaction), (bytes) => {
    const wrong = transaction.confirmations.find(
      (one) => one.contract !== true && byKey(bytes, one) === undefined,
    );
    return wrong === undefined
      ? Result.void
      : Result.fail(
          invalid(`The signature of ${wrong.owner} is not one of ${transaction.safeTxHash}`),
        );
  });

/** `isValidSignature(bytes,bytes)`: how a Safe before 1.5.0 asks a contract. */
const LEGACY = "0x20c13b0b";

/**
 * All that a contract answers it with for a signature that is its own. An address that answers what
 * it was asked, as the precompile at 4 does, starts with this word too: its answer goes on.
 */
const YES = LEGACY.padEnd(66, "0");

/** `isValidSignature(bytes, signature)` as the ABI encodes the call. */
const question = (bytes: Hex.Hex, signature: Hex.Hex): Hex.Hex => {
  const shown = Account.tail(bytes);
  const after = padded((64 + shown.length / 2).toString(16));
  return `${LEGACY}${padded("40")}${after}${shown}${Account.tail(signature)}`;
};

/** Whether a contract says that a signature is its own, asked as the Safe that it owns asks it. */
const byContract = (
  bytes: Hex.Hex,
  { owner, signature }: Safe.Confirmation,
  legacy: boolean,
): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  legacy
    ? Effect.map(
        Account.answer(owner, question(bytes, signature), "latest"),
        (said) => said === YES,
      )
    : unpiped(Account.ask(owner, hashOf(bytes), signature));

/**
 * The confirmations whose signature is of the owner they name: the others are left out. A key is
 * recovered here. A contract is asked, one `eth_call` each.
 */
export const valid = (
  bytes: Hex.Hex,
  confirmations: ReadonlyArray<Safe.Confirmation>,
  legacy: boolean,
): Effect.Effect<ReadonlyArray<Safe.Confirmation>, Transport.Error, Transport.Transport> =>
  Effect.map(
    Effect.forEach(
      confirmations,
      (confirmation) =>
        confirmation.contract === true
          ? Effect.map(byContract(bytes, confirmation, legacy), (is) => (is ? [confirmation] : []))
          : Effect.sync(() => [byKey(bytes, confirmation)].filter((one) => one !== undefined)),
      { concurrency: "unbounded" },
    ),
    (each) => each.flat(),
  );

/**
 * An owner who approves: with a signature, or by a hash approved on chain or the sending itself.
 */
export type Approval =
  | Safe.Confirmation
  | { readonly owner: Address.Address; readonly approved: true };

/**
 * The bytes of a signature that a contract reads at its place: the length of the others is
 * `offset`.
 */
const placed = (approval: Approval, offset: number): readonly [fixed: string, end: string] => {
  const owner = padded(approval.owner.slice(2));
  if ("approved" in approval) return [`${owner}${padded("")}01`, ""];
  const signature = approval.signature.slice(2);
  if (approval.contract !== true) return [signature, ""];
  return [
    `${owner}${padded(offset.toString(16))}00`,
    `${padded((signature.length / 2).toString(16))}${signature}`,
  ];
};

/** Approvals as the contract reads them. */
export const pack = (approvals: ReadonlyArray<Approval>): Result.Result<Hex.Hex, SafeError> => {
  const sorted = approvals.toSorted((a, b) => (a.owner < b.owner ? -1 : 1));
  const twice = sorted.find(({ owner }, index) => sorted[index - 1]?.owner === owner);
  if (twice !== undefined) {
    return Result.fail(
      invalid(`${twice.owner} is there twice: a Safe takes one signature of each owner`),
    );
  }
  const short = sorted.find(
    (approval) =>
      !("approved" in approval) &&
      approval.contract !== true &&
      (Bytes.sized(approval.signature, 65) === undefined ||
        !["1b", "1c", "1f", "20"].includes(approval.signature.slice(-2).toLowerCase())),
  );
  if (short !== undefined) {
    return Result.fail(
      invalid(
        `The signature of ${short.owner} is not that of a key, 65 bytes that end with v: say contract: true for one of a contract`,
      ),
    );
  }
  let start = "";
  let end = "";
  for (const approval of sorted) {
    const [fixed, after] = placed(approval, sorted.length * 65 + end.length / 2);
    start += fixed;
    end += after;
  }
  return Result.succeed(`0x${start}${end}` as Hex.Hex);
};

/**
 * What `pack` wrote, read back as confirmations. An approval on chain, or by the sending, is left
 * out: it is no signature. The contract reads its owners in order, and so ends the list here.
 */
export const unpack = (bytes: Hex.Hex, packed: Hex.Hex): ReadonlyArray<Safe.Confirmation> => {
  const digits = packed.slice(2);
  const found: Array<Safe.Confirmation> = [];
  // the bytes of the contracts start where the first of them says
  let end = digits.length;
  let last = "";
  for (let at = 0; at + 130 <= end; at += 130) {
    const part = `0x${digits.slice(at, at + 130)}` as Hex.Hex;
    const v = part.slice(130);
    const isKey = v !== "00" && v !== "01";
    const owner = isKey
      ? Result.getOrUndefined(ofKey(bytes, part))?.owner
      : (`0x${part.slice(26, 66)}` as Address.Address);
    if (owner === undefined || owner <= last) break;
    last = owner;
    if (isKey) found.push({ owner, signature: part });
    if (v !== "00") continue;
    const start = Number(`0x${part.slice(66, 130)}`) * 2;
    const length = Number(`0x${digits.slice(start, start + 64) || "0"}`) * 2;
    end = Math.min(end, start);
    const signature = `0x${digits.slice(start + 64, start + 64 + length)}` as Hex.Hex;
    found.push({ owner, signature, contract: true });
  }
  return found;
};

/**
 * A signature as another tool writes it, read as a confirmation: 65 bytes of a key, or what `pack`
 * writes for one contract, or the bytes of a contract alone. `undefined` for an approval on chain:
 * the chain says it.
 */
export const read = (owner: Address.Address, signature: Hex.Hex): Safe.Confirmation | undefined => {
  if (signature.slice(2, 66).toLowerCase() !== padded(owner.slice(2))) {
    return signature.length === 132 ? { owner, signature } : { owner, signature, contract: true };
  }
  // it starts with the owner: `v` says whether its bytes follow, or an approval
  const at = 2 + Number(`0x${signature.slice(66, 130)}`) * 2;
  const length = Number(`0x${signature.slice(at, at + 64)}`) * 2;
  const bytes = signature.slice(at + 64, at + 64 + length);
  return signature.slice(130, 132) === "00" && length > 0 && bytes.length === length
    ? { owner, signature: `0x${bytes}`, contract: true }
    : undefined;
};
