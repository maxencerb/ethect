/**
 * Node answers saved once from a public keyless mainnet endpoint
 * (ethereum-rpc.publicnode.com) on 2026-12-11, gzipped JSON of the `result`
 * field exactly as the node sent it.
 *
 * ```text
 * block-full     eth_getBlockByNumber(0x1960181, true): 295 transactions,
 *                24 legacy, 264 EIP-1559, 4 EIP-4844, 3 EIP-7702
 * receipts       eth_getBlockReceipts(0x1960181): 295 receipts, 618 logs
 * logs           eth_getLogs over blocks 0x1960118..0x1960181 for the ERC-20
 *                Transfer topic of USDT, USDC and WETH: the first 5,000 logs
 * fee-history    eth_feeHistory(1024 blocks, 0x1960181, [10, 25, 50, 75, 90])
 * transaction    one EIP-1559 transaction of that block
 * receipt        its receipt, with 9 logs
 * ```
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));

/** Reads one saved answer, parsed. Each call parses the file again: the value is the caller's own. */
export const load = <T = any>(name: string): T =>
  JSON.parse(gunzipSync(readFileSync(join(here, `${name}.json.gz`))).toString("utf8"));

/** The saved answers, as the node sent them (wire JSON, no bigint). */
export const wire = {
  block: () => load("block-full"),
  receipts: () => load<Array<any>>("receipts"),
  logs: () => load<Array<any>>("logs"),
  feeHistory: () => load("fee-history"),
  transaction: () => load("transaction"),
  receipt: () => load("receipt"),
};
