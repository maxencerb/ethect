/**
 * Frames: the steps of a frame transaction (EIP-8141, experimental, as it was at commit
 * `3c628d52` on 2026-12-22). Each says who is called, as whom, and with which limits.
 *
 * - `call` and `batch` are calls of the account.
 * - `verify` asks an account to accept the transaction, and `expiry` gives it an end.
 * - `entryPoint` is a call that is not the account's.
 *
 * They are values: nothing is asked of a node. `FrameTx.prepare` takes them.
 *
 * What this module exports can change in any release.
 */
import { DateTime, Effect } from "effect";
import * as Call from "../call/Call.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { EXPIRY_LENGTH, EXPIRY_VERIFIER } from "./frames/protocol.ts";

/** Two budgets. Neither borrows from the other, nor from another frame. */
export interface Gas {
  /** For what the frame runs and reads. */
  readonly execution: bigint;
  /** For what it adds to the state: a new account, a new slot, new code. */
  readonly state: bigint;
}

/** One step of a frame transaction. */
export interface Frame {
  /**
   * - `"sender"`: a call of the account
   * - `"verify"`: an account that accepts, or a contract that can refuse. It changes nothing
   * - `"default"`: a call of the entry point of the protocol, `0x…aa`
   * - its number, `"0x4"`: a mode of a later text. A node may give one, and none is sent
   */
  readonly mode: "default" | "verify" | "sender" | Hex.Hex;
  /** Who is called. Absent: the account that sends. */
  readonly target?: Address.Address | undefined;
  /** What the target may accept in this frame: that the account sends, that it pays itself. */
  readonly approves: "nothing" | "payment" | "execution" | "both";
  /** All or nothing with the frame after it. */
  readonly atomic: boolean;
  /** Bits of a later text. A node may give some, and none is sent. */
  readonly flags?: bigint | undefined;
  /** Wei sent with the call. Only a `"sender"` frame sends some. */
  readonly value: bigint;
  readonly data: Hex.Hex;
  /** What it may use at most. */
  readonly gas: Gas;
}

/** A frame whose limits may still be missing: `FrameTx.prepare` asks the node for them. */
export interface Draft extends Omit<Frame, "gas"> {
  readonly gas?: Gas | undefined;
}

/**
 * What an account without code of its own takes to accept: the read of the account, and of its
 * key where it set one. What is left over is not paid.
 */
const VERIFY_GAS: Gas = { execution: 10_000n, state: 0n };

/**
 * The same, of an account that pays for another: 120 bytes of state at 1,530 gas each, for the
 * account that sends, which may not exist yet. The frame that pays is where it is made.
 */
const SPONSOR_GAS: Gas = { ...VERIFY_GAS, state: 183_600n };

/** What the contract of the expiry takes: its read, and the comparison of two numbers. */
const EXPIRY_GAS: Gas = { execution: 5_000n, state: 0n };

/** A call of the account. On its own: when it fails, the frames after it still run. */
export const call = <F = never>(
  call: Call.Call<any, any, F> & { readonly to: Address.Address },
  { gas }: { readonly gas?: Gas } = {},
): Effect.Effect<Draft, AbiError | F> =>
  Effect.map(Call.encode<F>(call), ({ data, value }) => ({
    mode: "sender",
    target: call.to,
    approves: "nothing",
    atomic: false,
    value,
    data,
    ...(gas !== undefined && { gas }),
  }));

/** Calls of the account that all succeed, or leave nothing behind. */
export const batch = <F = never>(
  calls: ReadonlyArray<Call.Call<any, any, F> & { readonly to: Address.Address }>,
): Effect.Effect<ReadonlyArray<Draft>, AbiError | F> =>
  Effect.forEach(calls, (each, index) =>
    // each one is tied to the next, and the last one to nothing
    Effect.map(call<F>(each), (frame) => ({ ...frame, atomic: index < calls.length - 1 })),
  );

/**
 * Asks an account to accept the transaction. Default: the one that sends, for both sending and
 * paying. It says yes when a proof of the transaction is by its key. An account with code of
 * its own is given `data`, and needs its `gas`: no node measures it.
 */
export const verify = ({
  approves = "both",
  target,
  data = "0x",
  gas = approves === "payment" ? SPONSOR_GAS : VERIFY_GAS,
}: {
  readonly approves?: "payment" | "execution" | "both";
  readonly target?: Address.Address;
  readonly data?: Hex.Hex;
  readonly gas?: Gas;
} = {}): Draft => ({
  mode: "verify",
  ...(target !== undefined && { target }),
  approves,
  atomic: false,
  value: 0n,
  data,
  gas,
});

/**
 * The transaction is in no block after this time. It goes before the frames that verify: a node
 * passes on no other order. A block says its time in seconds: a part of one is dropped.
 */
export const expiry = (at: DateTime.DateTime): Draft => {
  const seconds = Math.max(0, Math.floor(DateTime.toEpochMillis(at) / 1000));
  return {
    mode: "verify",
    target: EXPIRY_VERIFIER,
    approves: "nothing",
    atomic: false,
    value: 0n,
    data: `0x${seconds.toString(16).padStart(2 * EXPIRY_LENGTH, "0")}`,
    gas: EXPIRY_GAS,
  };
};

/** A call whose caller is the entry point of the protocol, `0x…aa`, and not the account. */
export const entryPoint = ({
  target,
  data = "0x",
  atomic = false,
  gas,
}: {
  readonly target: Address.Address;
  readonly data?: Hex.Hex;
  readonly atomic?: boolean;
  readonly gas?: Gas;
}): Draft => ({
  mode: "default",
  target,
  approves: "nothing",
  atomic,
  value: 0n,
  data,
  ...(gas !== undefined && { gas }),
});
