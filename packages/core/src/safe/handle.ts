/**
 * What a signer that is a Safe answers a submit with: a `Tx.Handle` of kind `"safe"`, whose id says
 * all it takes to find the transaction again with a node alone, whoever executes it and whenever.
 *
 * ```text
 * 0x9f…e1.42.21500000-40                       left to the owners
 * 0x9f…e1.42.21500000-40.0xa1…:0x5c…07         executed at once: who sent it, and the transaction
 * 0x9f…e1.42.21500000-40.0xa1…:eip5792:0x77…   executed at once, by a sender that gave a handle: its
 *                                              account, its kind and its id
 * 0x9f…e1.42.21500000-40.0xb2….0xa1…:0x5c…07   executed at once, with the signature of the owner 0xb2…
 * 0x9f…e1.42.21500000-40.0xa1…:?               0xa1… was asked to send it, and did not say whether it did
 * └ the hash the owners sign
 *         └ its nonce
 *            └ the block it was made at, and the nonce of the Safe there
 * ```
 */
import { Option } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Tx from "../tx/Tx.ts";
import type * as Safe from "./Safe.ts";

/** The kind of the handles of a Safe. */
export const KIND = "safe";

const ID_REGEXP =
  /^(0x[0-9a-f]{64})\.(\d{1,15})\.(\d{1,30})-(\d{1,15})(?:(?:\.(0x[0-9a-f]{40}))?\.(0x[0-9a-f]{40}):(?:(0x[0-9a-f]{64})|\?|([^:]+):(.+)))?$/s;

const executedBy = (execution: Tx.Pending | Address.Address): string =>
  typeof execution === "string"
    ? `.${execution}:?`
    : `.${execution.from}:${execution._tag === "Handle" ? `${execution.kind}:${execution.id}` : execution.hashes[0]}`;

/**
 * The handle of a transaction, and what its sender answered when it is executed at once, with the
 * owner who signed it when sending it was not the approval. A sender that did not say whether it
 * sent it is there by its account.
 */
export const handleOf = (
  { safe, chainId, safeTxHash, fields, since }: Safe.Transaction,
  execution?: Tx.Pending | Address.Address,
  signedBy?: Address.Address,
): Tx.Handle => ({
  _tag: "Handle",
  kind: KIND,
  id: `${safeTxHash}.${fields.nonce}.${since.block}-${since.nonce}${signedBy === undefined ? "" : `.${signedBy}`}${execution === undefined ? "" : executedBy(execution)}`,
  from: safe,
  chainId,
});

/**
 * All that a handle says: `Safe.Submitted`, and the nonce it was made for, known to be its own or
 * not.
 */
export interface Sent extends Safe.Submitted {
  readonly nonce: number;
  /** Who was asked to execute it at once, and did not say whether it sent it. */
  readonly asked?: Address.Address;
}

/** What the id of a handle says, when it is one of a Safe. */
export const read = (pending: Tx.Pending): Option.Option<Sent> => {
  const read = pending._tag === "Handle" && pending.kind === KIND && ID_REGEXP.exec(pending.id);
  if (!read) return Option.none();
  const { chainId, from: safe } = pending;
  const [, safeTxHash, nonce, block, then, signedBy, account, hash, kind = "", id = ""] = read;
  const from = account as Address.Address;
  const isSaid = hash !== undefined || kind !== "";
  return Option.some({
    safe,
    chainId,
    safeTxHash: safeTxHash as Hash.Hash,
    nonce: Number(nonce),
    since: { block: BigInt(block!), nonce: Number(then) },
    ...(signedBy !== undefined && { signedBy: signedBy as Address.Address }),
    ...(account !== undefined && !isSaid && { asked: from }),
    ...(isSaid && {
      execution:
        hash === undefined
          ? { _tag: "Handle" as const, kind, id, from, chainId }
          : { _tag: "Transactions" as const, hashes: [hash as Hash.Hash], from, chainId },
    }),
  });
};

/**
 * What the pending of a submit says when it is of a Safe: the hash its owners sign, its nonce, and
 * what the owner sent when it was executed at once. None for the pending of another signer.
 *
 * It is read from the id of the handle: nothing is asked. The nonce is left out when sending it was
 * the approval: another transaction may get in before it, and it runs at the nonce after then.
 */
export const submitted = (pending: Tx.Pending): Option.Option<Safe.Submitted> =>
  Option.map(read(pending), ({ nonce, asked, ...sent }) =>
    (asked ?? sent.execution) !== undefined && sent.signedBy === undefined
      ? sent
      : { ...sent, nonce },
  );
