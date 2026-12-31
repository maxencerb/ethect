/**
 * The transactions of the L2 that deposits become. The L2 derives each from its log and from
 * nothing else, so that it is known before the L2 has it.
 */
import type * as Chain from "../../chain/Chain.ts";
import * as Ev from "../../contract/Ev.ts";
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import { word } from "../../internal/integer.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import { logsOf } from "../logs.ts";
import { TransactionDeposited } from "../OptimismPortal.ts";

/** The transaction of the L2 a deposit becomes, with the names its node gives the fields. */
export interface Transaction {
  readonly type: "0x7e";
  /** Its hash on the L2. */
  readonly hash: Hash.Hash;
  /** What tells it from any other deposit: made of the block of the L1 and the place of its log. */
  readonly sourceHash: Hash.Hash;
  /** Who sent it. A contract of the L1 has another address here than there. */
  readonly from: Address.Address;
  /** What it calls. Absent when it creates a contract. */
  readonly to?: Address.Address;
  /** The ether that came from the L1. The L2 gives it to `from` first, whatever the call does. */
  readonly mint: bigint;
  /** The ether `from` sends to `to`. */
  readonly value: bigint;
  /** The gas that was bought for it on the L1. */
  readonly gas: bigint;
  /**
   * Whether the chain itself made it, and it takes no gas of its block. Always `false` since the
   * upgrade Regolith, in 2023.
   */
  readonly isSystemTx: boolean;
  readonly input: Hex.Hex;
  /** The bytes the hash is of. An L2 takes them from its own derivation, and from nobody else. */
  readonly serialized: Hex.Hex;
}

/** What a hash is made of, so that no two kinds of deposit share one. Zero is a user's. */
const USER_DEPOSIT = new Uint8Array(32);

/** The byte a deposit transaction starts with. */
const DEPOSIT_TYPE = Uint8Array.of(0x7e);

/**
 * The transaction of one deposit. `opaqueData` packs the ether that came in (32 bytes), the
 * ether sent on (32), the gas (8), whether it creates a contract (1), then the data.
 */
export const transactionOf = ({
  from,
  to,
  opaqueData,
  log,
}: InstanceType<typeof TransactionDeposited>): Transaction => {
  const packed = Bytes.fromDigits(opaqueData, 2);
  const integer = (start: number, end: number) => Bytes.toUint(packed.subarray(start, end));
  const isCreation = packed[72] === 1;
  const [mint, value, gas] = [integer(0, 32), integer(32, 64), integer(64, 72)];
  const place = Hash.keccak256(
    Bytes.concat([Bytes.fromDigits(log.blockHash, 2), Bytes.fromDigits(word(log.logIndex))]),
  );
  const sourceHash = Hash.keccak256(Bytes.concat([USER_DEPOSIT, Bytes.fromDigits(place, 2)]));
  const input = packed.subarray(73);
  const bytes = Rlp.encode(
    [
      Bytes.fromDigits(sourceHash, 2),
      Bytes.fromDigits(from, 2),
      isCreation ? Bytes.empty : Bytes.fromDigits(to, 2),
      Bytes.fromUint(mint),
      Bytes.fromUint(value),
      Bytes.fromUint(gas),
      // not a transaction of the system
      Bytes.empty,
      input,
    ],
    DEPOSIT_TYPE,
  );
  return {
    type: "0x7e",
    hash: Hash.keccak256(bytes),
    sourceHash,
    from,
    ...(isCreation ? undefined : { to }),
    mint,
    value,
    gas,
    isSystemTx: false,
    input: Hex.fromBytes(input),
    serialized: Hex.fromBytes(bytes),
  };
};

/** Whether a deposit is of the version whose bytes are known. There is one. */
export const isKnown = ({ version }: InstanceType<typeof TransactionDeposited>): boolean =>
  version === 0n;

/** Those of the deposits to `chain`, in the order of the logs. */
export const transactions = (
  chain: Chain.OpStack,
  { logs }: { readonly logs: Receipt.Receipt["logs"] },
): ReadonlyArray<Transaction> =>
  Ev.decode(TransactionDeposited, logsOf(logs, chain.opStack.portal))
    .filter(isKnown)
    .map(transactionOf);
