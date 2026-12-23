/**
 * What a wallet signed, read back from its bytes: `eth_signTransaction`
 * answers a transaction, and says neither its nonce nor its chain.
 *
 * ```text
 * typed (EIP-2718)   type ‖ rlp([chainId, nonce, …])
 * legacy             rlp([nonce, gasPrice, gas, to, value, data, v, r, s])
 * ```
 *
 * Any typed transaction is read, of a type `Transaction.parse` does not know too: a chain may
 * have its own, and they all start with these two fields.
 */
import { Result } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import * as V from "../../crypto/transaction/v.ts";

/** Where a transaction keeps its nonce and its chain. */
export interface Read {
  readonly nonce: number;
  /** Absent from a legacy transaction signed for no chain in particular. */
  readonly chainId: number | undefined;
}

const isBytes = (item: Rlp.Item | undefined): item is Uint8Array => item instanceof Uint8Array;

/** The nonce and the chain of a signed transaction, or `undefined` when the bytes are not one. */
export const read = (raw: Uint8Array): Read | undefined => {
  // a typed transaction starts with its type, a legacy one with its list
  const typed = raw[0] !== undefined && raw[0] < 0x80;
  const fields = Result.getOrUndefined(Rlp.decode(raw.subarray(typed ? 1 : 0)));
  if (fields === undefined || isBytes(fields)) return undefined;
  const [chain, nonce] = typed ? [fields[0], fields[1]] : [fields[6], fields[0]];
  if (!isBytes(chain) || !isBytes(nonce)) return undefined;
  const said = Bytes.toUint(chain);
  const chainId = typed ? said : V.read(said)?.chainId;
  return {
    nonce: Number(Bytes.toUint(nonce)),
    chainId: chainId === undefined ? undefined : Number(chainId),
  };
};
