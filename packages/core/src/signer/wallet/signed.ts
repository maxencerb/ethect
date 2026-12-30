/**
 * What a wallet signed, read back from its bytes: `eth_signTransaction`
 * answers a transaction, and says neither its nonce, nor its chain, nor what it calls.
 *
 * ```text
 * typed (EIP-2718)   type ‖ rlp([chainId, nonce, …])
 * legacy             rlp([nonce, gasPrice, gas, to, value, data, v, r, s])
 * ```
 *
 * A type of Ethereum has to hold its signature. A type only one chain has is read as one that
 * starts with these two fields, and nothing is known of its signature. zkSync's `0x71` starts
 * with its nonce instead: that nonce is taken for the chain, and the answer is refused as one for
 * another chain. What one of these calls is not read.
 */
import { Result } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import { type Field, layouts, type Type, typeOfByte } from "../../crypto/transaction/layouts.ts";
import * as V from "../../crypto/transaction/v.ts";
import * as Hex from "../../primitives/Hex.ts";

/** What a signed transaction calls, as its bytes have it. */
export interface Called {
  /** `0x` for a deployment. */
  readonly to: Hex.Hex;
  readonly value: bigint;
  readonly data: Hex.Hex;
}

/** What is read of a signed transaction. */
export interface Read {
  readonly nonce: number;
  /** Absent from a legacy transaction signed for no chain in particular. */
  readonly chainId: number | undefined;
  /** Absent from a type of transaction that only one chain has. */
  readonly call?: Called;
}

const isBytes = (item: Rlp.Item | undefined): item is Uint8Array => item instanceof Uint8Array;

/** Whether an item can be the `r` or the `s` of a signature, which are above zero. */
const isScalar = (item: Rlp.Item | undefined) => isBytes(item) && item.some((byte) => byte !== 0);

/** The call among the fields of a transaction of Ethereum, or `undefined` when one is a list. */
const calledIn = (type: Type, items: ReadonlyArray<Rlp.Item>): Called | undefined => {
  const item = (field: Field) => items[layouts[type].fields.indexOf(field)];
  const [to, value, data] = [item("to"), item("value"), item("data")];
  if (!isBytes(to) || !isBytes(value) || !isBytes(data)) return undefined;
  return { to: Hex.fromBytes(to), value: Bytes.toUint(value), data: Hex.fromBytes(data) };
};

/**
 * The nonce, the chain and the call of a signed transaction. `"unsigned"` is one without its
 * signature, and `undefined` bytes that are no transaction.
 */
export const read = (raw: Uint8Array): Read | "unsigned" | undefined => {
  const [first] = raw;
  if (first === undefined) return undefined;
  // a typed transaction starts with its type, a legacy one with its list
  const typed = first < 0x80;
  const fields = Result.getOrUndefined(Rlp.decode(raw.subarray(typed ? 1 : 0)));
  if (fields === undefined || isBytes(fields)) return undefined;
  const type = typeOfByte(first);
  const call = type && calledIn(type, fields);
  if (type !== undefined) {
    const ending = fields.slice(layouts[type].fields.length);
    if (fields.length < layouts[type].fields.length || ![0, 3].includes(ending.length)) {
      return undefined;
    }
    // a legacy transaction to sign for one chain ends with that chain and two zeros (EIP-155)
    if (!isScalar(ending[1]) || !isScalar(ending[2])) return "unsigned";
    if (call === undefined) return undefined;
  }
  const [chain, nonce] = typed ? [fields[0], fields[1]] : [fields[6], fields[0]];
  if (!isBytes(chain) || !isBytes(nonce)) return undefined;
  const said = Bytes.toUint(chain);
  const chainId = typed ? said : V.read(said)?.chainId;
  return {
    nonce: Number(Bytes.toUint(nonce)),
    chainId: chainId === undefined ? undefined : Number(chainId),
    ...(call !== undefined && { call }),
  };
};
