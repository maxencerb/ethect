import { Schema } from "effect";
import { readFileSync } from "node:fs";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import { base, optimism, unichain } from "../../src/chains.ts";
import { type Address, type Hash, Hex } from "../../src/index.ts";
import { Receipt } from "../../src/rpc.ts";

export const chains = { base, optimism, unichain };

/**
 * Deposits of 2026-12-24: the receipt of Ethereum, and the transactions of the L2 its node gave
 * for them. Some are of ether, the others of tokens.
 */
export const recorded = (
  JSON.parse(
    readFileSync(new URL("../fixtures/op-stack/deposits.json", import.meta.url), "utf8"),
  ) as ReadonlyArray<{
    readonly chain: keyof typeof chains;
    readonly receipt: unknown;
    readonly arrived: ReadonlyArray<{ readonly hash: Hash.Hash; readonly from: string }>;
  }>
).map(({ receipt, chain, arrived }) => ({
  name: chain,
  chain: chains[chain],
  arrived,
  receipt: Schema.decodeUnknownSync(Receipt.schema)(receipt),
}));

export type Log = Receipt.Receipt["logs"][number];

/** The log of a deposit to Base, one of ether that was recorded. */
export const portalLog = recorded[1]!.receipt.logs[0] as Log;

const uint = (value: bigint, size: number) => Hex.padStart(`0x${value.toString(16)}`, size);

let place = 0;

/** The log of another deposit to Base, with 90,000 gas. */
export const deposited = (
  from: Address.Address,
  to: Address.Address,
  {
    mint = 0n,
    value = mint,
    isCreation = false,
    data = "0x",
  }: {
    readonly mint?: bigint;
    readonly value?: bigint;
    readonly isCreation?: boolean;
    readonly data?: Hex.Hex;
  },
): Log => {
  const [event, , , version] = portalLog.topics;
  const packed = Hex.concat([
    uint(mint, 32),
    uint(value, 32),
    uint(90_000n, 8),
    isCreation ? "0x01" : "0x00",
    data,
  ]);
  return {
    ...portalLog,
    // each is another log of its block
    logIndex: (place += 1),
    topics: [event, Hex.padStart(from, 32), Hex.padStart(to, 32), version] as Log["topics"],
    data: encodeAbiParameters(parseAbiParameters("bytes"), [packed]),
  };
};
