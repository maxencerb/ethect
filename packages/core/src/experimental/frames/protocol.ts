/**
 * The numbers and the addresses of EIP-8141, at the commit `spec` names. What the text changes
 * is changed here.
 */
import type * as Address from "../../primitives/Address.ts";

/** The text this follows. */
export const spec = {
  eip: 8141,
  commit: "3c628d520099909688da7543dd20ea3af0907f7a",
  date: "2026-12-22",
} as const;

/** The byte a frame transaction starts with (EIP-2718). */
export const TYPE = 0x06;

/** The modes, each at its number on the wire. */
export const modes = ["default", "verify", "sender", "proof"] as const;

/** What a frame may approve, each at its number in the two lowest bits of the flags. */
export const scopes = ["nothing", "payment", "execution", "both"] as const;

/** The other bits of the flags. */
export const ATOMIC = 0x04;
/** Every bit of the flags the text gives a meaning in a transaction. */
export const KNOWN_FLAGS = 0b111n;
/** A proof frame hashed without its proof. No transaction carries it. */
export const ELIDED = 0x40;

/** Who calls in every frame that is not a call of the account. */
export const ENTRY_POINT = "0x00000000000000000000000000000000000000aa" as Address.Address;

/** The contract that refuses a transaction after a time, given as 8 bytes. */
export const EXPIRY_VERIFIER = "0x81413f0cf12e9b6a49b1d0439e081c577d57ffff" as Address.Address;
export const EXPIRY_LENGTH = 8;

/** The verifiers of the protocol itself. */
export const SECP256K1_VERIFIER = "0x00000000000000000000000000000000000081a1" as Address.Address;
export const LEANSPHINCS_VERIFIER = "0x00000000000000000000000000000000000081a3" as Address.Address;

export const MAX_FRAMES = 64;

/** The most gas a transaction may execute (EIP-7825), and the most with its state (EIP-8037). */
export const MAX_EXECUTION_GAS = 16_777_216n;
export const MAX_GAS = 4_294_967_295n;

/** What a transaction costs before any frame runs. */
export const INTRINSIC_GAS = 9_000n;
export const GAS_PER_FRAME = 475n;
/** Of a frame that sends ether to another account (EIP-2780). */
export const VALUE_GAS = 6_000n;
/** Of a zero byte of data. Any other byte costs four times as much. */
export const GAS_PER_TOKEN = 4n;
/** The least a byte costs: of a frame, and of the proof of a verifier of the protocol. */
export const FLOOR_GAS_PER_BYTE = 64n;
export const PROOF_FLOOR_GAS_PER_BYTE = 48n;
