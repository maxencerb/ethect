/**
 * What a wallet signed, read back from its bytes: `eth_signTransaction`
 * answers a transaction, and says neither its nonce nor its chain.
 *
 * ```text
 * typed (EIP-2718)   type ‖ rlp([chainId, nonce, …])
 * legacy             rlp([nonce, gasPrice, gas, to, value, data, v, r, s])
 * ```
 *
 * A type of Ethereum has to hold its signature. A type only one chain has is read as one that
 * starts with these two fields, and nothing is known of its signature. zkSync's `0x71` starts
 * with its nonce instead: that nonce is taken for the chain, and the answer is refused as one for
 * another chain.
 */
import { Result } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import { layouts, typeOfByte } from "../../crypto/transaction/layouts.ts";
import * as V from "../../crypto/transaction/v.ts";

/** Where a transaction keeps its nonce and its chain. */
export interface Read {
  readonly nonce: number;
  /** Absent from a legacy transaction signed for no chain in particular. */
  readonly chainId: number | undefined;
}

const isBytes = (item: Rlp.Item | undefined): item is Uint8Array => item instanceof Uint8Array;

/** Whether an item can be the `r` or the `s` of a signature, which are above zero. */
const isScalar = (item: Rlp.Item | undefined) => isBytes(item) && item.some((byte) => byte !== 0);

/**
 * The nonce and the chain of a signed transaction. `"unsigned"` is one without its signature,
 * and `undefined` bytes that are no transaction.
 */
export const read = (raw: Uint8Array): Read | "unsigned" | undefined => {
  const [first] = raw;
  if (first === undefined) return undefined;
  // a typed transaction starts with its type, a legacy one with its list
  const typed = first < 0x80;
  const fields = Result.getOrUndefined(Rlp.decode(raw.subarray(typed ? 1 : 0)));
  if (fields === undefined || isBytes(fields)) return undefined;
  const type = typeOfByte(first);
  if (type !== undefined) {
    const ending = fields.slice(layouts[type].fields.length);
    if (fields.length < layouts[type].fields.length || ![0, 3].includes(ending.length)) {
      return undefined;
    }
    // a legacy transaction to sign for one chain ends with that chain and two zeros (EIP-155)
    if (!isScalar(ending[1]) || !isScalar(ending[2])) return "unsigned";
  }
  const [chain, nonce] = typed ? [fields[0], fields[1]] : [fields[6], fields[0]];
  if (!isBytes(chain) || !isBytes(nonce)) return undefined;
  const said = Bytes.toUint(chain);
  const chainId = typed ? said : V.read(said)?.chainId;
  return {
    nonce: Number(Bytes.toUint(nonce)),
    chainId: chainId === undefined ? undefined : Number(chainId),
  };
};
