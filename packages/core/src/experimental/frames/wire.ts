/**
 * A frame transaction as its bytes, and as the bytes that are hashed. Nothing here is checked:
 * `rules.ts` is asked first.
 *
 * ```text
 * 0x06 ‖ rlp([chainId, [], nonce, sender, [proofs…, frames…], [maxFee, tip], blob hashes])
 * a frame       [mode, flags, target, [execution, state], value, data]
 * a proof's     data = size of the key ‖ size of the message ‖ key ‖ message ‖ proof
 *   hashed      its flags say 0x40, and the proof is its length, in 4 bytes
 * ```
 */
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Frame } from "../Frame.ts";
import type { Fields, Proof, Signed, Unsigned } from "../FrameTx.ts";
import type { Prover } from "../Prover.ts";
import { ATOMIC, ELIDED, modes, scopes, TYPE } from "./protocol.ts";

/** What a proof says, whether it is made or not: who checks it, whose it is, and of what. */
export interface Claim {
  readonly verifier?: Address.Address | undefined;
  readonly key: Hex.Hex;
  readonly message: 32 | 40 | Hex.Hex;
  /** How many bytes the proof takes. */
  readonly length: number;
  readonly gas: bigint;
}

/** The claim of a prover, or that of a proof it made: the same one. */
export const claimOf = (proof: Prover | Proof): Claim =>
  "proof" in proof
    ? { ...proof, length: Hex.size(proof.proof) }
    : { ...proof, message: proof.hash };

const type = Uint8Array.of(TYPE);
const none = Uint8Array.of();
const bytes = (hex: Hex.Hex) => Bytes.fromDigits(hex, 2);
const target = (address: Address.Address | undefined) =>
  address === undefined ? none : bytes(address);
const uint = (value: number | bigint) => Bytes.fromUint(BigInt(value));

/** The claim as the verifier reads it. The hash is written as zeros: it cannot hold itself. */
const claimed = ({ key, message }: Claim): Uint8Array => {
  const [mine, said] = [
    bytes(key),
    typeof message === "number" ? new Uint8Array(message) : bytes(message),
  ];
  return Bytes.concat([Uint8Array.of(mine.length, said.length), mine, said]);
};

/** A frame of the transaction as an RLP list. */
export const frameItem = ({
  mode,
  approves,
  atomic,
  flags = 0n,
  value,
  data,
  gas,
  ...frame
}: Frame): Rlp.Item => [
  uint((modes as ReadonlyArray<string>).indexOf(mode)),
  uint(BigInt(scopes.indexOf(approves) | (atomic ? ATOMIC : 0)) | flags),
  target(frame.target),
  [uint(gas.execution), uint(gas.state)],
  uint(value),
  bytes(data),
];

const proofItem = (claim: Claim, flags: number, proof: Uint8Array): Rlp.Item => [
  uint(modes.indexOf("proof")),
  uint(flags),
  target(claim.verifier),
  [uint(claim.gas), none],
  none,
  Bytes.concat([claimed(claim), proof]),
];

/** The frame of a proof, with `proof` as its bytes. */
export const proven = (claim: Claim, proof: Uint8Array): Rlp.Item => proofItem(claim, 0, proof);

/** The frame of a proof as it is hashed: how long the proof is, and nothing of it. */
const elided = (claim: Claim): Rlp.Item => {
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, claim.length);
  return proofItem(claim, ELIDED, length);
};

const transaction = (
  { chainId, nonce, sender, frames, maxFee, maxPriorityFeePerGas, blobVersionedHashes }: Fields,
  proofs: ReadonlyArray<Rlp.Item>,
): Uint8Array =>
  Rlp.encode(
    [
      uint(chainId),
      // more nonces than one: a place the text keeps, and nothing goes there yet
      [],
      uint(nonce),
      bytes(sender),
      [...proofs, ...frames.map(frameItem)],
      [uint(maxFee), uint(maxPriorityFeePerGas)],
      (blobVersionedHashes ?? []).map(bytes),
    ],
    type,
  );

/** What a node takes. */
export const encode = (signed: Signed): Uint8Array =>
  transaction(
    signed,
    signed.proofs.map((proof) => proven(claimOf(proof), bytes(proof.proof))),
  );

/** What is hashed: the same bytes before the proofs are made and after. */
export const preimage = (tx: Unsigned | Signed): Uint8Array =>
  transaction(
    tx,
    tx.proofs.map((proof) => elided(claimOf(proof))),
  );
