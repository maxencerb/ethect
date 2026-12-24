/**
 * What a node means when it refuses a request for logs over too many blocks.
 * It says its limit in words, not in a code, and each client has its own
 * words: this is the one place of the events where the text of an error is
 * read.
 */
import type { RpcError } from "../errors/RpcError.ts";

/** The clients whose words are known. */
export type Client = "geth" | "reth" | "erigon" | "besu" | "nitro";

/**
 * What each client writes, in lowercase, when a range holds more blocks than
 * it reads at once: `#` is any number. Their limit follows these words, but for
 * Besu, which sends it as the `data` of its error.
 */
export const clients: Readonly<Record<Client, string>> = {
  geth: "exceed maximum block range",
  reth: "query exceeds max block range",
  erigon: "query block range exceeds server limit, narrow your filter",
  besu: "requested range exceeds maximum rpc range limit",
  nitro: "query spans # blocks (# to #), but only",
};

/** The gateways whose words are known: each is named by where its answer was recorded. */
export type Gateway =
  | "1rpc"
  | "baseazul"
  | "blastapi"
  | "blockpi"
  | "blockrazor"
  | "drpc"
  | "flashbots"
  | "mevblocker"
  | "optimism"
  | "pocket"
  | "tenderly";

/**
 * What a gateway in front of nodes writes for a limit of its own, in
 * lowercase: only those that say a limit on blocks plainly, right after these
 * words. Tenderly writes them in the `data` of its error.
 */
export const gateways: Readonly<Record<Gateway, string>> = {
  "1rpc": "eth_getlogs is limited to # -",
  baseazul: "block range exceeds limit of",
  blastapi: "eth_getlogs requests with up to a",
  blockpi: "eth_getlogs is limited to",
  blockrazor: "log query range must not exceed",
  drpc: "ranges over",
  flashbots: "block range greater than",
  mevblocker: "range # exceeds limit of",
  optimism: "eth_getlogs is limited to a",
  pocket: "block range exceeds maximum",
  tenderly: "block range too large: maximum",
};

/** A range refused for its number of blocks, with the most the node reads at once when it says so. */
export interface TooManyBlocks {
  readonly limit: bigint | undefined;
}

/** The words of a table as a pattern, with a number where they have a `#`. */
export const patternOf = (words: string): string =>
  words.replace(/[()]/g, "\\$&").replaceAll("#", "\\d+");

// The words of a client or of a gateway, then the limit when one follows: "… 1000", "…: 1000",
// "… 10,000". Some begin as others do: the longest are looked for first.
const wording = new RegExp(
  `(?:${[...Object.values(clients), ...Object.values(gateways)]
    .sort((a, b) => b.length - a.length)
    .map(patternOf)
    .join("|")})(?::? (\\d[\\d,]*))?`,
  "i",
);

const number = /^\d+$/;

/**
 * Whether a node refused a range for its number of blocks: its message, or the
 * text in its `data`, has the words of a client or of a gateway. `undefined` for any other refusal,
 * which says nothing of how many blocks the node reads: too many logs, a rate
 * limit, an error of its own.
 */
export const of = ({ message, data }: RpcError): TooManyBlocks | undefined => {
  const text = typeof data === "string" ? data : "";
  const words = wording.exec(message) ?? wording.exec(text);
  if (words === null) return undefined;
  const limit = words[1]?.replaceAll(",", "") ?? (number.test(text) ? text : undefined);
  return { limit: limit === undefined ? undefined : BigInt(limit) };
};
