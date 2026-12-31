/** `eth_` methods that read the state of accounts: balance, nonce, code, storage and proofs. */
import { Effect, Schema, SchemaGetter, SchemaIssue } from "effect";
import * as Account from "../../shapes/chain/Account.ts";
import * as Address from "../../../primitives/Address.ts";
import * as BlockId from "../../shapes/BlockId.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { optional, record } from "../../../internal/schema.ts";
import { quoted } from "../../../internal/quoted.ts";
import * as Word from "../../../internal/word.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Proof from "../../shapes/chain/Proof.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const NullOr = Schema.NullOr;

/** The balance of an account, in wei. */
export const getBalance = Method.make<[address: _, block?: _]>()(
  "eth_getBalance",
  [Address.wireSchema, optional(BlockId.schema)],
  Quantity.schema,
);

/** The number of transactions an account has sent: its next nonce. */
export const getTransactionCount = Method.make<[address: _, block?: _]>()(
  "eth_getTransactionCount",
  [Address.wireSchema, optional(BlockId.schema)],
  Quantity.numberSchema,
);

/** The code of a contract; `0x` for an account without code. */
export const getCode = Method.make<[address: _, block?: _]>()(
  "eth_getCode",
  [Address.wireSchema, optional(BlockId.schema)],
  Hex.schema,
);

/**
 * The value of one storage slot of a contract. Here as in every method that
 * takes one, a slot may be written short (`"0x0"`) and is sent as 32 bytes.
 */
export const getStorageAt = Method.make<[address: _, slot: _, block?: _]>()(
  "eth_getStorageAt",
  [Address.wireSchema, Word.schema, optional(BlockId.schema)],
  Hex.schema,
);

/** The values of several storage slots of several contracts, in the order asked. */
export const getStorageValues = Method.make<[slots: _, block?: _]>()(
  "eth_getStorageValues",
  [record(Address.wireSchema, Schema.Array(Word.schema)), optional(BlockId.schema)],
  record(Address.wireSchema, Schema.Array(Hex.schema)),
);

const PROOF = "eth_getProof";
const ofProof = [Address.wireSchema, Schema.Array(Word.schema), optional(BlockId.schema)] as const;

/** A slot in full: a node may write it short, or in capitals. */
const inFull = (slot: Hex.Hex): Hex.Hex =>
  `0x${slot.slice(2).toLowerCase().replace(/^0+/, "").padStart(64, "0")}`;

/** A proof of this account and these slots: one for each, in the order asked, its key in full. */
const proofOf = (address: Address.Address, slots: ReadonlyArray<Hex.Hex>) =>
  Proof.schema.pipe(
    Schema.decodeTo(Schema.toType(Proof.schema), {
      decode: SchemaGetter.transformEffect((proof: Proof.Proof) => {
        const refused = (message: string) =>
          Effect.fail(new SchemaIssue.InvalidValue({ message }, proof));
        if (proof.address !== address) {
          return refused(`it is about the account ${proof.address}, and ${address} was asked`);
        }
        const left = new Set(slots.map(inFull));
        // some clients sort the slots, and give one that is asked twice once
        const given = new Map(proof.storageProof.map((slot) => [inFull(slot.key), slot]));
        for (const key of given.keys()) {
          if (!left.delete(key))
            return refused(`it has the slot ${quoted(key)}, which was not asked`);
        }
        for (const key of left) return refused(`it has not the slot ${key}, which was asked`);
        const storageProof = slots.map((slot) => {
          const key = inFull(slot);
          // each is there: a slot that was asked and not given is refused above
          return { ...given.get(key)!, key };
        });
        return Effect.succeed({ ...proof, storageProof });
      }),
      encode: SchemaGetter.passthrough(),
    }),
  );

const askProof = Method.make<[address: _, slots: _, block?: _]>()(PROOF, ofProof, Proof.schema);

/**
 * The Merkle proof of an account, its balance and its nonce, and of the given storage slots
 * (EIP-1186).
 *
 * An answer about another account or about other slots is refused, as one of another shape is: a
 * proof holds for what it names, and `Proof.verify` cannot tell what was asked.
 */
export const getProof: typeof askProof = /* @__PURE__ */ (() =>
  Object.assign(
    // what the answer has to be depends on what was asked: each call has a result of its own
    (...args: Parameters<typeof askProof>) =>
      Method.make()(PROOF, ofProof, proofOf(args[0], args[1]))(...args),
    { method: askProof.method, params: askProof.params, result: askProof.result },
  ))();

/** An account's nonce, balance, storage root and code hash. Not served by every client. */
export const getAccount = Method.make<[address: _, block: _]>()(
  "eth_getAccount",
  [Address.wireSchema, BlockId.schema],
  NullOr(Account.schema),
);
