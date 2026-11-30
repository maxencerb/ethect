/**
 * What a wallet signed, read back from its bytes: `eth_signTransaction`
 * answers a transaction, and says neither its nonce nor its chain.
 *
 * ```text
 * typed (EIP-2718)   type ‖ rlp([chainId, nonce, …])
 * legacy             rlp([nonce, gasPrice, gas, to, value, data, v, r, s])
 *                    the chain is in `v` (EIP-155): v = chainId * 2 + 35 + parity
 * ```
 */

/** Where a transaction keeps its nonce and its chain. */
export interface Read {
  readonly nonce: number;
  /** Absent from a legacy transaction signed for no chain in particular. */
  readonly chainId: number | undefined;
}

/** A big-endian number. */
const uint = (bytes: Uint8Array): bigint =>
  bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);

/** An RLP item: where its content is, `[start, end)`, and whether it is a list. */
interface Item {
  readonly start: number;
  readonly end: number;
  readonly list: boolean;
}

/** The RLP item at `at`, or `undefined` when the bytes end before it does. */
const item = (bytes: Uint8Array, at: number): Item | undefined => {
  const first = bytes[at];
  if (first === undefined) return undefined;
  // a byte below 0x80 is its own content
  if (first < 0x80) return { start: at, end: at + 1, list: false };
  // A string from 0x80, a list from 0xc0. A length up to 55 is in the first byte, a longer
  // one in the bytes that follow it.
  const list = first >= 0xc0;
  const [short, long] = list ? [0xc0, 0xf7] : [0x80, 0xb7];
  const start = at + 1 + Math.max(first - long, 0);
  const length = first > long ? Number(uint(bytes.subarray(at + 1, start))) : first - short;
  return start + length <= bytes.length ? { start, end: start + length, list } : undefined;
};

/**
 * The fields of a transaction: the items of the RLP list at `at`, each as its
 * bytes. A field that is itself a list, as an access list is, is `undefined`.
 */
const fieldsAt = (
  bytes: Uint8Array,
  at: number,
): ReadonlyArray<Uint8Array | undefined> | undefined => {
  const whole = item(bytes, at);
  if (whole === undefined || !whole.list) return undefined;
  const fields: Array<Uint8Array | undefined> = [];
  for (let next = whole.start; next < whole.end;) {
    const field = item(bytes, next);
    // a field that ends after the list is no field of it
    if (field === undefined || field.end > whole.end) return undefined;
    fields.push(field.list ? undefined : bytes.subarray(field.start, field.end));
    next = field.end;
  }
  return fields;
};

/** The nonce and the chain of a signed transaction, or `undefined` when the bytes are not one. */
export const read = (raw: Uint8Array): Read | undefined => {
  // a typed transaction starts with its type, a legacy one with its list
  const typed = raw[0] !== undefined && raw[0] < 0x80;
  const fields = fieldsAt(raw, typed ? 1 : 0);
  const [chain, nonce] = typed ? [fields?.[0], fields?.[1]] : [fields?.[6], fields?.[0]];
  if (chain === undefined || nonce === undefined) return undefined;
  const v = uint(chain);
  const chainId = typed ? v : v >= 35n ? (v - 35n) / 2n : undefined;
  return {
    nonce: Number(uint(nonce)),
    chainId: chainId === undefined ? undefined : Number(chainId),
  };
};
