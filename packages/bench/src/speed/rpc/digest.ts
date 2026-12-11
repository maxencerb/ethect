/**
 * What lets the contenders of one group be compared: a digest that every
 * library's output maps to (values, not shapes: viem and ox keep extra wire
 * fields, ethect names and drops some), and a strict comparison for the
 * variants of ethect, which must give exactly what the built package gives.
 */

const str = (value: unknown) => (value === undefined || value === null ? "-" : String(value));

/** The transaction values every library decodes, as text. */
const transaction = (tx: any) =>
  [
    tx.hash,
    str(tx.from).toLowerCase(),
    str(tx.to).toLowerCase(),
    str(tx.nonce),
    str(tx.gas),
    str(tx.value),
    tx.type,
    str(tx.maxFeePerGas ?? tx.gasPrice),
    str(tx.chainId),
    str(tx.blockNumber),
    str(tx.transactionIndex),
    tx.input.length,
  ].join("|");

const log = (entry: any) =>
  [
    str(entry.address).toLowerCase(),
    entry.topics.join(","),
    entry.data.length,
    str(entry.blockNumber),
    str(entry.logIndex),
    str(entry.transactionIndex),
    entry.transactionHash,
  ].join("|");

const receipt = (entry: any) =>
  [
    entry.transactionHash,
    str(entry.status),
    str(entry.gasUsed),
    str(entry.cumulativeGasUsed),
    str(entry.effectiveGasPrice),
    str(entry.blockNumber),
    str(entry.transactionIndex),
    entry.logs.map(log).join(";"),
  ].join("|");

export const digest = {
  block: (block: any) =>
    [
      str(block.number),
      str(block.gasUsed),
      str(block.baseFeePerGas),
      str(block.timestamp),
      block.transactions.map(transaction).join("\n"),
    ].join("\n"),
  transaction,
  receipt,
  receipts: (list: ReadonlyArray<any>) => list.map(receipt).join("\n"),
  log,
  logs: (list: ReadonlyArray<any>) => list.map(log).join("\n"),
  feeHistory: (fees: any) =>
    [
      str(fees.oldestBlock),
      fees.baseFeePerGas.map(str).join(","),
      fees.gasUsedRatio.join(","),
      (fees.reward ?? []).map((row: ReadonlyArray<unknown>) => row.map(str).join(",")).join(";"),
    ].join("\n"),
};

/** JSON with bigints, and keys sorted when `sorted`: the same value whatever its key order. */
export const canonical = (value: unknown, sorted = true): string =>
  JSON.stringify(value, (_, each) => {
    if (typeof each === "bigint") return `${each}n`;
    if (sorted && each !== null && typeof each === "object" && !Array.isArray(each)) {
      return Object.fromEntries(
        Object.keys(each)
          .sort()
          .map((key) => [key, each[key]]),
      );
    }
    return each;
  });

/**
 * Fails unless each variant gives what `reference` gives: the same values, and
 * the same key order unless `anyOrder`.
 */
export const assertSame = (
  label: string,
  reference: unknown,
  variants: Readonly<Record<string, unknown>>,
  anyOrder: ReadonlyArray<string> = [],
) => {
  for (const [name, value] of Object.entries(variants)) {
    const sorted = anyOrder.includes(name);
    if (canonical(value, sorted) !== canonical(reference, sorted)) {
      throw new Error(`${label}: ${name} does not give what the built package gives`);
    }
  }
};
