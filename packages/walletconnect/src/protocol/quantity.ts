/** A number as JSON-RPC writes it. */
export const quantity = (value: number | bigint): string => `0x${value.toString(16)}`;
