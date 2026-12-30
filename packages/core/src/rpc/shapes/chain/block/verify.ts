/** The check that a header is the one of a hash. */
import { Effect } from "effect";
import * as Bytes from "../../../../crypto/bytes.ts";
import * as Rlp from "../../../../crypto/Rlp.ts";
import { quoted } from "../../../../internal/quoted.ts";
import type * as Address from "../../../../primitives/Address.ts";
import * as Hash from "../../../../primitives/Hash.ts";
import * as Hex from "../../../../primitives/Hex.ts";
import type { Header } from "../Block.ts";
import { BlockInvalid } from "./errors.ts";

/**
 * A header whose hash is known to be right: the fields that the hash is of, and no other. What a
 * node writes beside them, such as `size` and `totalDifficulty`, is not covered by the hash.
 */
export interface Verified {
  readonly hash: Hash.Hash;
  readonly parentHash: Hash.Hash;
  readonly sha3Uncles: Hash.Hash;
  readonly miner: Address.Address;
  readonly stateRoot: Hash.Hash;
  readonly transactionsRoot: Hash.Hash;
  readonly receiptsRoot: Hash.Hash;
  readonly logsBloom: Hex.Hex;
  readonly difficulty: bigint;
  readonly number: bigint;
  readonly gasLimit: bigint;
  readonly gasUsed: bigint;
  readonly timestamp: bigint;
  readonly extraData: Hex.Hex;
  readonly mixHash: Hash.Hash;
  readonly nonce: Hex.Hex;
  readonly baseFeePerGas?: bigint;
  readonly withdrawalsRoot?: Hash.Hash;
  readonly blobGasUsed?: bigint;
  readonly excessBlobGas?: bigint;
  readonly parentBeaconBlockRoot?: Hash.Hash;
  readonly requestsHash?: Hash.Hash;
  readonly blockAccessListHash?: Hash.Hash;
  readonly slotNumber?: bigint;
}

/** How a field is written in a header. None for a value that no header can hold. */
type Write = (value: unknown) => Uint8Array | undefined;

const bytes =
  (size: number): Write =>
  (value) =>
    Bytes.sized(value, size);
const hash = bytes(32);
/**
 * An integer with no leading zero, which makes zero no byte at all. A negative one has bits at any
 * height: it is refused as one that is too large is.
 */
const uint: Write = (value) =>
  typeof value === "bigint" && value >> 256n === 0n ? Bytes.fromUint(value) : undefined;
const data: Write = (value) => (Hex.isHex(value) ? Bytes.whole(value) : undefined);

type Field = readonly [name: Exclude<keyof Verified, "hash">, write: Write];

/** The fields of every header, in the order they are hashed in. */
const always: ReadonlyArray<Field> = [
  ["parentHash", hash],
  ["sha3Uncles", hash],
  ["miner", bytes(20)],
  ["stateRoot", hash],
  ["transactionsRoot", hash],
  ["receiptsRoot", hash],
  ["logsBloom", bytes(256)],
  ["difficulty", uint],
  ["number", uint],
  ["gasLimit", uint],
  ["gasUsed", uint],
  ["timestamp", uint],
  ["extraData", data],
  ["mixHash", hash],
  ["nonce", bytes(8)],
];

/** Those that a fork added, each one after all that came before it. A header ends at its last. */
const added: ReadonlyArray<Field> = [
  // London, EIP-1559
  ["baseFeePerGas", uint],
  // Shanghai, EIP-4895
  ["withdrawalsRoot", hash],
  // Cancun, EIP-4844 and EIP-4788
  ["blobGasUsed", uint],
  ["excessBlobGas", uint],
  ["parentBeaconBlockRoot", hash],
  // Prague, EIP-7685
  ["requestsHash", hash],
  // Amsterdam, EIP-7928 and EIP-7843
  ["blockAccessListHash", hash],
  ["slotNumber", uint],
];

/**
 * Checks the hash of a block header: hashes its fields, compares with a hash you trust, and gives
 * the header back with those fields alone. It takes a block too, and says nothing of its body.
 *
 * With `Proof.verify` it ties a balance to a block hash: the hash gives the state root, and the
 * state root gives the balance. The `hash` that the block says of itself is not looked at.
 *
 * It hashes the headers of Ethereum, at every fork up to Amsterdam, and of the chains that kept
 * them. Any other header is refused, never taken for right.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const verify = (header: Header, trusted: Hash.Hash): Effect.Effect<Verified, BlockInvalid> =>
  Effect.suspend(() => {
    const invalid = (reason: BlockInvalid["reason"], why: string) =>
      Effect.fail(
        new BlockInvalid({ reason, message: `The header is not of ${quoted(trusted)}: ${why}` }),
      );
    const last = added.findLastIndex(([name]) => header[name] != null);
    const items: Array<Uint8Array> = [];
    const verified: Record<string, unknown> = {};
    for (const [field, write] of [...always, ...added.slice(0, last + 1)]) {
      const value = header[field];
      if (value == null) {
        const why = `it has no ${field}. The block is pending, or its chain has headers of its own`;
        return invalid({ _tag: "Missing", field }, why);
      }
      const item = write(value);
      if (item === undefined) return invalid({ _tag: "Malformed", field }, `no ${field} is that`);
      items.push(item);
      verified[field] = value;
    }
    const found = Hash.keccak256(Rlp.encode(items));
    if (found !== trusted.toLowerCase()) {
      const why = `its fields give ${found}. One was changed, it is another block, or its chain hashes a field that this version of ethect does not know`;
      return invalid({ _tag: "OtherHash", hash: found }, why);
    }
    // `always` and `added` name the fields of `Verified`, which the loop above went through
    return Effect.succeed({ ...verified, hash: found } as unknown as Verified);
  });
