/**
 * The most gas a frame transaction can use, of each kind.
 *
 * ```text
 * execution  the larger of
 *              9,000, 475 a frame, 6,000 for each that sends ether, its data at 4 a token,
 *              and the execution limit of every frame
 *              9,000, and 64 for each byte of the frames, 48 for those of a proof
 * state      the state limit of every frame
 * ```
 */
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import type { Frame, Gas } from "../Frame.ts";
import type { Signed, Unsigned } from "../FrameTx.ts";
import {
  FLOOR_GAS_PER_BYTE,
  GAS_PER_FRAME,
  GAS_PER_TOKEN,
  INTRINSIC_GAS,
  LEANSPHINCS_VERIFIER,
  PROOF_FLOOR_GAS_PER_BYTE,
  SECP256K1_VERIFIER,
  VALUE_GAS,
} from "./protocol.ts";
import { type Claim, claimOf, frameItem, proven } from "./wire.ts";

/** A zero byte is one token, and any other is four. */
const tokens = (data: Uint8Array): number =>
  data.reduce((sum, byte) => sum + (byte === 0 ? 1 : 4), 0);

const sum = (values: ReadonlyArray<bigint>): bigint => values.reduce((all, one) => all + one, 0n);

/** What one frame adds to the three sums. */
interface Cost {
  /** Paid before it runs. */
  readonly intrinsic: bigint;
  readonly floor: bigint;
  readonly gas: Gas;
}

const size = (item: Rlp.Item) => BigInt(Rlp.encode(item).length);

const ofFrame = (frame: Frame, sender: string): Cost => {
  const { target, value, data, gas } = frame;
  const sends = value > 0n && target !== undefined && target !== sender;
  return {
    intrinsic: GAS_PER_TOKEN * BigInt(tokens(Bytes.fromDigits(data, 2))) + (sends ? VALUE_GAS : 0n),
    floor: FLOOR_GAS_PER_BYTE * size(frameItem(frame)),
    gas,
  };
};

/**
 * What the proof is made of is not known before it is made, so its bytes all cost as if none
 * was zero.
 */
const ofProof = (claim: Claim): Cost => {
  const unknown = new Uint8Array(claim.length).fill(1);
  const item = proven(claim, unknown) as ReadonlyArray<Rlp.Item>;
  const { verifier } = claim;
  const ofProtocol = verifier === SECP256K1_VERIFIER || verifier === LEANSPHINCS_VERIFIER;
  const discount = ofProtocol ? FLOOR_GAS_PER_BYTE - PROOF_FLOOR_GAS_PER_BYTE : 0n;
  return {
    intrinsic: GAS_PER_TOKEN * BigInt(tokens(item[5] as Uint8Array)),
    floor: FLOOR_GAS_PER_BYTE * size(item) - discount * BigInt(claim.length),
    gas: { execution: claim.gas, state: 0n },
  };
};

/** The most the transaction can use, before what it uses is known. */
export const most = ({ sender, frames, proofs }: Unsigned | Signed): Gas => {
  const costs = [
    ...proofs.map((proof) => ofProof(claimOf(proof))),
    ...frames.map((frame) => ofFrame(frame, sender)),
  ];
  const run = sum(costs.map(({ intrinsic, gas }) => GAS_PER_FRAME + intrinsic + gas.execution));
  const floor = sum(costs.map((cost) => cost.floor));
  return {
    execution: INTRINSIC_GAS + (run > floor ? run : floor),
    state: sum(costs.map(({ gas }) => gas.state)),
  };
};
