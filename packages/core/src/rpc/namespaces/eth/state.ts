/** `eth_` methods that read the state of accounts: balance, nonce, code, storage and proofs. */
import { Effect, Schema } from "effect";
import { CodecError } from "../../../errors/CodecError.ts";
import type { Transport } from "../../../transport/Transport.ts";
import * as Account from "../../shapes/chain/Account.ts";
import * as Address from "../../../primitives/Address.ts";
import * as BlockId from "../../shapes/BlockId.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { optional, record } from "../../../internal/schema.ts";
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

/** The digits of a slot that count: a node may write it short, or in full. */
const digitsOf = (slot: string | undefined) => slot?.toLowerCase().replace(/^0x0*/, "");

/** `eth_getProof`, whose answer is refused when it is about something else than was asked. */
const ofWhatWasAsked = <
  M extends Method.Any &
    ((
      ...args: [address: Address.Address, slots: ReadonlyArray<Hex.Hex>, block?: BlockId.BlockId]
    ) => Effect.Effect<Proof.Proof, Method.Error, Transport>),
>(
  ask: M,
): M => {
  const { method, params, result } = ask;
  const checked = (...args: Parameters<M>) =>
    Effect.flatMap(ask(...args), (proof) => {
      const [address, slots] = args;
      const { storageProof } = proof;
      const isOfThese =
        proof.address === address.toLowerCase() &&
        storageProof.length === slots.length &&
        slots.every((slot, index) => digitsOf(slot) === digitsOf(storageProof[index]?.key));
      if (isOfThese) return Effect.succeed(proof);
      const cause = new Error("it is about another account, or about other slots, than was asked");
      return Effect.fail(new CodecError({ method, on: "result", value: proof, cause }));
    });
  // it takes and gives what `ask` does
  return Object.assign(checked, { method, params, result }) as unknown as M;
};

/**
 * The Merkle proof of an account and of the given storage slots (EIP-1186).
 *
 * An answer about another account or about other slots is refused, as one of another shape is: a
 * proof holds for what it names, and `Proof.verify` cannot tell what was asked.
 */
export const getProof = ofWhatWasAsked(
  Method.make<[address: _, slots: _, block?: _]>()(
    "eth_getProof",
    [Address.wireSchema, Schema.Array(Word.schema), optional(BlockId.schema)],
    Proof.schema,
  ),
);

/** An account's nonce, balance, storage root and code hash. Not served by every client. */
export const getAccount = Method.make<[address: _, block: _]>()(
  "eth_getAccount",
  [Address.wireSchema, BlockId.schema],
  NullOr(Account.schema),
);
