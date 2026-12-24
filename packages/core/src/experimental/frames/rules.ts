/**
 * The rules a frame transaction is refused by, whatever the state of the chain: those of the
 * text, in its order. A node would say the same, later and in fewer words.
 */
import { Result } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { Frame } from "../Frame.ts";
import type { Signed, Unsigned } from "../FrameTx.ts";
import { FrameTxInvalid, FrameTxTooLarge } from "./errors.ts";
import { most } from "./gas.ts";
import {
  EXPIRY_LENGTH,
  EXPIRY_VERIFIER,
  MAX_EXECUTION_GAS,
  MAX_FRAMES,
  MAX_GAS,
  modes,
  scopes,
} from "./protocol.ts";
import { type Claim, claimOf } from "./wire.ts";

/** The failure of a rule, `undefined` when it holds. */
type Problem = string | undefined;

/** How many bytes a hex string holds, or `undefined` when it holds none it can be read as. */
const sizeOf = (hex: unknown): number | undefined =>
  Hex.isHex(hex) && hex.length % 2 === 0 ? Hex.size(hex) : undefined;

const isZero = (hex: Hex.Hex) => /^0x0*$/.test(hex);

const uint = (name: string, value: bigint, bits: bigint): Problem =>
  value >= 0n && value < 2n ** bits
    ? undefined
    : `${name} is ${value}: it is a number of ${bits} bits`;

const count = (name: string, value: number): Problem =>
  Number.isSafeInteger(value) && value >= 0
    ? undefined
    : `${name} is ${value}: it is a whole number`;

const sized = (name: string, hex: Hex.Hex, size: number): Problem =>
  sizeOf(hex) === size ? undefined : `${name} is ${hex}: it is ${size} bytes of 0x-prefixed hex`;

/** The first rule that does not hold. */
const first = (problems: ReadonlyArray<() => Problem>): Problem => {
  for (const problem of problems) {
    const found = problem();
    if (found !== undefined) return found;
  }
  return undefined;
};

const ofProof = ({ verifier, key, message, length, gas }: Claim): Problem =>
  first([
    () => (verifier === undefined ? undefined : sized("verifier", verifier, 20)),
    () => {
      const size = sizeOf(key) ?? 0;
      if (size < 32 || size > 64) return "key takes 32 to 64 bytes: an address is padded to 32";
      return isZero(key) ? "key is zero, which is the key of nobody" : undefined;
    },
    () => {
      if (typeof message === "number") return undefined;
      const size = sizeOf(message) ?? 0;
      if (size < 32 || size > 64) return "message takes 32 to 64 bytes";
      return isZero(message) && (size === 32 || size === 40)
        ? `message is ${size} zeros, which stands for the hash of the transaction: write ${size}`
        : undefined;
    },
    () => (length < 2 ** 32 ? count("length", length) : `length is ${length}: it takes 4 bytes`),
    () => uint("gas", gas, 64n),
  ]);

/** The rules of one frame, beside the ones around it. */
const ofFrame = (
  { mode, target, approves, atomic, flags, value, data, gas }: Frame,
  sender: string,
  before: Frame | undefined,
  after: Frame | undefined,
): Problem =>
  first([
    // a plain program may give any text here
    () =>
      mode === ("proof" as string)
        ? "it is a proof: proofs have a list of their own"
        : (modes as ReadonlyArray<string>).includes(mode)
          ? undefined
          : `its mode is ${mode}, which is none of this text`,
    () =>
      (flags ?? 0n) === 0n ? undefined : `its flags have the bits ${flags}, which mean nothing yet`,
    () => (scopes.includes(approves) ? undefined : `approves is ${approves}`),
    () => (target === undefined ? undefined : sized("target", target, 20)),
    () => uint("value", value, 256n),
    () =>
      value > 0n && mode !== "sender"
        ? `value is ${value} in a "${mode}" frame: only a "sender" frame sends ether`
        : undefined,
    () => (sizeOf(data) === undefined ? "data is not whole bytes of 0x-prefixed hex" : undefined),
    () => uint("gas.execution", gas.execution, 64n),
    () => uint("gas.state", gas.state, 64n),
    () =>
      (approves === "execution" || approves === "both") && target !== undefined && target !== sender
        ? `it approves "${approves}" and its target is ${target}: only the account that sends says that it does`
        : undefined,
    () => {
      if (!atomic) return undefined;
      if (mode === "verify") return `it is atomic, which a "verify" frame cannot be`;
      if (after === undefined) return "it is atomic, and no frame follows it";
      return after.mode === "verify"
        ? `it is atomic, and the frame after it is a "verify" one: no batch holds one`
        : undefined;
    },
    () =>
      (atomic || before?.atomic === true) && approves !== "nothing"
        ? `it approves "${approves}" inside a batch: nothing is approved there`
        : undefined,
    () =>
      mode === "verify" &&
      target === EXPIRY_VERIFIER &&
      (approves !== "nothing" || gas.state !== 0n || sizeOf(data) !== EXPIRY_LENGTH)
        ? `it is an expiry: it approves nothing, adds no state, and its data is a time in ${EXPIRY_LENGTH} bytes`
        : undefined,
  ]);

const isExpiry = ({ mode, target }: Frame) => mode === "verify" && target === EXPIRY_VERIFIER;

/** The rules of the transaction itself. Those on its gas are asked once its frames are known good. */
const ofWhole = (tx: Unsigned | Signed): Problem => {
  const { chainId, nonce, sender, frames, maxFee, maxPriorityFeePerGas } = tx;
  const total = frames.length + tx.proofs.length;
  return first([
    () => count("chainId", chainId),
    () =>
      nonce >= 0n && nonce < 2n ** 64n - 1n
        ? undefined
        : `nonce is ${nonce}: it is a number of 64 bits, but the last`,
    () =>
      (tx.nonceKeys ?? []).length > 0
        ? "The transaction has nonce keys: the text keeps their place empty"
        : undefined,
    () => sized("sender", sender, 20),
    () => uint("maxFee", maxFee, 128n),
    () => uint("maxPriorityFeePerGas", maxPriorityFeePerGas, 128n),
    () =>
      total === 0 || total > MAX_FRAMES
        ? `The transaction has ${total} frames, its proofs included: it takes 1 to ${MAX_FRAMES}`
        : undefined,
    () =>
      frames.filter(isExpiry).length > 1 ? "The transaction has more than one expiry" : undefined,
    () =>
      (tx.blobVersionedHashes ?? []).some((hash) => sizeOf(hash) !== 32 || !hash.startsWith("0x01"))
        ? "Each of blobVersionedHashes is 32 bytes that start with 0x01"
        : undefined,
  ]);
};

const ofGas = (tx: Unsigned | Signed): Problem => {
  const { execution, state } = most(tx);
  if (execution > MAX_EXECUTION_GAS) {
    return `The transaction may execute ${execution} gas: ${MAX_EXECUTION_GAS} is the most`;
  }
  return execution + state > MAX_GAS
    ? `The transaction may use ${execution + state} gas: ${MAX_GAS} is the most`
    : undefined;
};

const problemOf = (tx: Unsigned | Signed): FrameTxInvalid | undefined => {
  const { proofs, frames, sender } = tx;
  const whole = ofWhole(tx);
  if (whole !== undefined) return new FrameTxInvalid({ message: whole });
  for (const [index, proof] of proofs.entries()) {
    const found =
      "proof" in proof && sizeOf(proof.proof) === undefined
        ? "proof is not whole bytes of 0x-prefixed hex"
        : ofProof(claimOf(proof));
    if (found !== undefined) {
      return new FrameTxInvalid({ message: `The proof at index ${index}: ${found}` });
    }
  }
  for (const [frame, each] of frames.entries()) {
    const found = ofFrame(each, sender, frames[frame - 1], frames[frame + 1]);
    if (found !== undefined) {
      return new FrameTxInvalid({ message: `The frame at index ${frame}: ${found}`, frame });
    }
  }
  const gas = ofGas(tx);
  return gas === undefined ? undefined : new FrameTxTooLarge({ message: gas });
};

/** The transaction, when every rule holds. */
export const check = <T extends Unsigned | Signed>(tx: T): Result.Result<T, FrameTxInvalid> => {
  const problem = problemOf(tx);
  return problem === undefined ? Result.succeed(tx) : Result.fail(problem);
};
