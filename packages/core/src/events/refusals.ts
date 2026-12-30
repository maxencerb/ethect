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
 * it reads at once: `#` is any number, and `@` is the limit. With no `@` the
 * limit follows these words, when one does: Besu sends it as the `data` of its
 * error.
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
  | "alchemy"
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
 * lowercase: only those that say a limit on blocks plainly. Words that would
 * fit a limit on anything name what is counted, after the `@`. Tenderly writes
 * them in the `data` of its error.
 */
export const gateways: Readonly<Record<Gateway, string>> = {
  "1rpc": "eth_getlogs is limited to # - @ block",
  alchemy: "eth_getlogs requests with up to a @ block",
  baseazul: "block range exceeds limit of",
  blastapi: "eth_getlogs requests with up to a @ block",
  blockpi: "eth_getlogs is limited to @ block",
  blockrazor: "log query range must not exceed",
  drpc: "ranges over @ blocks",
  flashbots: "block range greater than",
  mevblocker: "range # exceeds limit of",
  optimism: "eth_getlogs is limited to a @ range",
  pocket: "block range exceeds maximum",
  tenderly: "block range too large: maximum",
};

/**
 * A range refused for its number of blocks, with the most the node reads at once when it says so.
 */
export interface TooManyBlocks {
  readonly limit: bigint | undefined;
}

/** A limit as nodes write one: "1000", "10,000", "2K". Not "10 000", "10.000" nor "1.5k". */
const limits = "(\\d[\\d,]*k?)(?![ .]\\d)";

/** The words of a table as a pattern, which captures the limit. */
export const patternOf = (words: string): string => {
  const pattern = words.replace(/[()]/g, "\\$&").replaceAll("#", "\\d+");
  // "… 1000", "…: 1000"
  return pattern.includes("@") ? pattern.replace("@", limits) : `${pattern}(?::? ${limits}\\b)?`;
};

const wording = new RegExp(
  [...Object.values(clients), ...Object.values(gateways)].map(patternOf).join("|"),
  "i",
);

const number = /^\d+$/;

/** The number a limit is written for. None for one that no chain has as many blocks as. */
const read = (limit: string): bigint | undefined => {
  if (limit.length > 30) return undefined;
  const digits = BigInt(limit.replace(/[,k]/gi, ""));
  return /k$/i.test(limit) ? digits * 1000n : digits;
};

/**
 * Whether a node refused a range for its number of blocks: its message, or the
 * text in its `data`, has the words of a client or of a gateway. `undefined` for any other refusal,
 * which says nothing of how many blocks the node reads: too many logs, a rate
 * limit, an error of its own.
 */
export const of = ({ message, data, reason }: RpcError): TooManyBlocks | undefined => {
  if (reason._tag === "RateLimited") return undefined;
  const text = typeof data === "string" ? data : "";
  const words = wording.exec(message) ?? wording.exec(text);
  if (words === null) return undefined;
  const limit =
    words.slice(1).find((captured) => captured !== undefined) ??
    (number.test(text) ? text : undefined);
  return { limit: limit === undefined ? undefined : read(limit) };
};
