/** Bytes to the frame transaction they are: `encode` of what this gives is the same bytes. */
import { Result } from "effect";
import * as Rlp from "../../crypto/Rlp.ts";
import {
  address,
  count,
  list,
  members,
  readers,
  type Reader,
  uint,
} from "../../crypto/transaction/read.ts";
import * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Frame, Gas } from "../Frame.ts";
import type { Proof, Signed } from "../FrameTx.ts";
import { FrameTxInvalid } from "./errors.ts";
import { ATOMIC, KNOWN_FLAGS, modes, scopes, TYPE } from "./protocol.ts";
import { check } from "./rules.ts";

/** A frame as it is written: its mode and its flags are numbers, and a proof is one too. */
export interface Written {
  readonly mode: bigint;
  readonly flags: bigint;
  readonly target?: Address.Address | undefined;
  readonly gas: Gas;
  readonly value: bigint;
  readonly data: Hex.Hex;
}

/** A transaction as it is written: its proofs are the first of its frames. */
interface Payload {
  readonly chainId: number;
  readonly nonceKeys: ReadonlyArray<bigint>;
  readonly nonce: bigint;
  readonly sender: Address.Address;
  readonly frames: ReadonlyArray<Written>;
  readonly fees: { readonly maxFee: bigint; readonly maxPriorityFeePerGas: bigint };
  readonly blobVersionedHashes: ReadonlyArray<Hash.Hash> | undefined;
}

const frame: Reader<Written> = members<Required<Written>>([
  ["mode", uint],
  ["flags", uint],
  ["target", readers.to as Reader<Address.Address>],
  [
    "gas",
    members<Gas>([
      ["execution", uint],
      ["state", uint],
    ]),
  ],
  ["value", uint],
  ["data", readers.data],
]);

const payload = members<Payload>([
  ["chainId", count],
  ["nonceKeys", list(uint)],
  ["nonce", uint],
  ["sender", address],
  ["frames", list(frame)],
  [
    "fees",
    members<Payload["fees"]>([
      ["maxFee", uint],
      ["maxPriorityFeePerGas", uint],
    ]),
  ],
  ["blobVersionedHashes", readers.blobVersionedHashes],
]);

const invalid = (message: string, frame?: number) =>
  Result.fail(new FrameTxInvalid({ message, ...(frame !== undefined && { frame }) }));

const PROOF = BigInt(modes.indexOf("proof"));

/** The two sizes of a hash: a message of so many zeros stands for it. */
const hashed = (message: Hex.Hex): 32 | 40 | Hex.Hex => {
  const size = Hex.size(message);
  return (size === 32 || size === 40) && /^0x0*$/.test(message) ? size : message;
};

const proofOf = (
  { flags, target, gas, value, data }: Written,
  index: number,
): Result.Result<Proof, FrameTxInvalid> => {
  const at = `The proof at index ${index}`;
  if (target === undefined) return invalid(`${at} has no verifier`);
  if (flags !== 0n || value !== 0n || gas.state !== 0n) {
    return invalid(`${at} has flags, a value or a limit of state: a proof has none`);
  }
  // two bytes say how long the key and the message are, and the proof is what is left
  const end = (bytes: number) => 2 + 2 * bytes;
  const [k, m] = [Number(`0x0${data.slice(2, 4)}`), Number(`0x0${data.slice(4, 6)}`)];
  if (Hex.size(data) < 2 + k + m) return invalid(`${at} is cut inside its key or its message`);
  return Result.succeed({
    verifier: target,
    key: `0x${data.slice(end(2), end(2 + k))}`,
    message: hashed(`0x${data.slice(end(2 + k), end(2 + k + m))}`),
    proof: `0x${data.slice(end(2 + k + m))}`,
    gas: gas.execution,
  });
};

/** Whether these flags say that a frame goes with the one after it. */
export const isAtomic = (flags: bigint): boolean => (flags & BigInt(ATOMIC)) !== 0n;

/** What a later text adds is kept as its number: `check` refuses it. */
const frameOf = (
  { mode, flags, target, gas, value, data }: Written,
  index: number,
): Result.Result<Frame, FrameTxInvalid> => {
  const at = `The frame at index ${index}`;
  const known = modes[Number(mode)];
  if (known === "proof") return invalid(`${at} is a proof: every proof goes before it`, index);
  const later = flags & ~KNOWN_FLAGS;
  return Result.succeed({
    mode: known ?? `0x${mode.toString(16)}`,
    ...(target !== undefined && { target }),
    approves: scopes[Number(flags & 0b11n)]!,
    atomic: isAtomic(flags),
    ...(later !== 0n && { flags: later }),
    value,
    data,
    gas,
  });
};

/** How many of the frames are proofs: the first ones. */
export const proofsOf = (written: ReadonlyArray<Pick<Written, "mode">>): number => {
  const found = written.findIndex(({ mode }) => mode !== PROOF);
  return found === -1 ? written.length : found;
};

/** The frames as they are written, as the proofs and the frames they are. */
export const separated = (
  written: ReadonlyArray<Written>,
): Result.Result<Pick<Signed, "proofs" | "frames">, FrameTxInvalid> => {
  const lead = proofsOf(written);
  return Result.all({
    proofs: Result.all(written.slice(0, lead).map(proofOf)),
    frames: Result.all(written.slice(lead).map(frameOf)),
  });
};

/** The transaction `bytes` are, when they are one and every rule holds. */
export const decode = (bytes: Uint8Array): Result.Result<Signed, FrameTxInvalid> =>
  Result.gen(function* () {
    if (bytes[0] !== TYPE) {
      return yield* invalid("The bytes do not start with 0x06, the type of a frame transaction");
    }
    const read = yield* Rlp.decode(bytes.subarray(1)).pipe(
      Result.flatMap((item) => payload("transaction", item)),
      Result.mapError(({ message }) => new FrameTxInvalid({ message })),
    );
    const { nonceKeys, frames, fees, blobVersionedHashes = [], ...rest } = read;
    return yield* check({
      ...rest,
      ...fees,
      ...(yield* separated(frames)),
      ...(nonceKeys.length > 0 && { nonceKeys }),
      ...(blobVersionedHashes.length > 0 && { blobVersionedHashes }),
    });
  });
