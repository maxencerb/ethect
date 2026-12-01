/**
 * The ABIs `abitype/abis` ships: the JSON ones, and the lists of signatures
 * beside them. viem depends on abitype, so they are found from where viem is.
 */
import { createRequire } from "node:module";
import type { Abi } from "viem";

const fromViem = createRequire(createRequire(import.meta.url).resolve("viem"));
const shipped = fromViem("abitype/abis") as Readonly<Record<string, ReadonlyArray<unknown>>>;

/** abitype's own: a JSON ABI as the signatures that declare it. viem does not export it. */
export const { formatAbi } = fromViem("abitype") as {
  readonly formatAbi: (abi: Abi) => ReadonlyArray<string>;
};

const ofKind = <Item>(kind: "string" | "object") =>
  Object.entries(shipped).filter(
    (entry): entry is [string, ReadonlyArray<Item>] => typeof entry[1][0] === kind,
  );

/**
 * A JSON ABI as viem and abitype read it right.
 *
 * - `uint` is written `uint256`. Solidity reads the two as one type and hashes
 *   `uint256`. viem hashes what is written, so its selector of a function that
 *   takes a `uint` is one no contract answers to.
 * - A function says its `stateMutability`. An ABI from before Solidity 0.4.16
 *   says it with `constant` and `payable`, which neither of them reads.
 */
const modern = (abi: ReadonlyArray<unknown>): Abi => {
  const written = JSON.stringify(abi).replaceAll(/"(u?int)((\[\d*\])*)"/g, '"$1256$2"');
  return (JSON.parse(written) as ReadonlyArray<Record<string, unknown>>).map((item) =>
    item["type"] !== "function" || "stateMutability" in item
      ? item
      : {
          ...item,
          stateMutability: item["constant"] ? "view" : item["payable"] ? "payable" : "nonpayable",
        },
  ) as unknown as Abi;
};

/** Every JSON ABI: as abitype ships it, and as viem reads it right. */
export const jsonAbis: ReadonlyArray<readonly [name: string, abi: Abi, readable: Abi]> = ofKind<
  Abi[number]
>("object").map(([name, abi]) => [name, abi, modern(abi)]);

/**
 * Every list of signatures. `fallback()` is left out of what viem is given:
 * abitype writes it `fallback() external`, and refuses its own fixture.
 */
export const signatureAbis: ReadonlyArray<
  readonly [name: string, signatures: ReadonlyArray<string>, parsable: ReadonlyArray<string>]
> = ofKind<string>("string").map(([name, signatures]) => [
  name,
  signatures,
  signatures.filter((signature) => signature !== "fallback()"),
]);
