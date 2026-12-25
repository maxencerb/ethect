/** A name as the contracts take it: its node (EIP-137) and its DNS encoding (ENSIP-10). */
import { keccak_256 } from "@noble/hashes/sha3.js";
import * as Hex from "../primitives/Hex.ts";

const encoder = new TextEncoder();

const labelHash = (label: string): Uint8Array => keccak_256(encoder.encode(label));

/**
 * The node of a normalised name: the hash of each label into the node of what
 * follows it, from the last label to the first. The empty name is 32 zero bytes.
 */
export const namehash = (name: string): Hex.Hex => {
  const labels = name === "" ? [] : name.split(".");
  const node = labels.reduceRight(
    (parent, label) => keccak_256(Uint8Array.of(...parent, ...labelHash(label))),
    new Uint8Array(32),
  );
  return Hex.fromBytes(node);
};

/** The longest label DNS can write: its length is one byte. */
const MAX_LABEL = 255;

/**
 * A normalised name as DNS writes it: each label after its length, then a
 * zero. A label too long for that is written as its hash, in brackets, which
 * the Universal Resolver reads.
 */
export const dnsEncoded = (name: string): Hex.Hex => {
  const labels = name === "" ? [] : name.split(".");
  const bytes = labels.flatMap((label) => {
    const text = encoder.encode(label);
    const written =
      text.length > MAX_LABEL
        ? encoder.encode(`[${Hex.fromBytes(labelHash(label)).slice(2)}]`)
        : text;
    return [written.length, ...written];
  });
  return Hex.fromBytes(Uint8Array.from([...bytes, 0]));
};
