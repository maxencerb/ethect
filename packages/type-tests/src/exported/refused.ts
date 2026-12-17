/**
 * What does not compile: a read where no reader is given, a write run as an effect, ether on a
 * call that is not payable, an option of a send before the verb, and `Call.read`, which is gone.
 * Each line that must be refused carries `@ts-expect-error`. The examples of the design "Calls as
 * effects", in a program that emits its declarations.
 */
import { type Address, Call, Erc20, type Transport, Tx } from "@ethect/core";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { expectType, type Same } from "../assert.js";
import { App, Lean } from "./layers.js";

declare const USDC: Address.Address;
declare const me: Address.Address;
declare const friend: Address.Address;
declare const amount: bigint;

// A read says what it needs.
export const read = Erc20(USDC).balanceOf(me);
// Call.Read<bigint>: an Effect<bigint, Call.Error, Transport | Call.Reader>
expectType<Same<typeof read, Call.Read<bigint>>>();
expectType<Same<Effect.Success<typeof read>, bigint>>();
expectType<Same<Effect.Error<typeof read>, Call.Error>>();
expectType<Same<Effect.Services<typeof read>, Transport.Transport | Call.Reader>>();
expectType<Same<Effect.Services<typeof Call.blockNumber>, Transport.Transport | Call.Reader>>();

// @ts-expect-error Call.Reader is missing: Transport.bare gives no reader
export const onBare: Effect.Effect<bigint, unknown> = read.pipe(Effect.provide(Lean));
// The line above lacks the HTTP client too. Given it, the reader alone is missing:
const served = Lean.pipe(Layer.provide(FetchHttpClient.layer));
// @ts-expect-error Call.Reader is missing: Transport.bare gives no reader, even with its client
export const onServed: Effect.Effect<bigint, unknown> = read.pipe(Effect.provide(served));
// and the same read on Transport.layer, which gives the reader, needs nothing more.
const app = App.pipe(Layer.provide(FetchHttpClient.layer));
export const onApp: Effect.Effect<bigint, unknown> = read.pipe(Effect.provide(app));

// @ts-expect-error a write is no effect: it is sent with Tx.send
export const notRun = Effect.runPromise(Erc20(USDC).transfer(friend, amount));

// @ts-expect-error transfer is not payable: it takes no ether
export const noValue = Erc20(USDC).transfer(friend, amount).pipe(Tx.value(1n));

// @ts-expect-error an option of a send goes after the verb: a call is no effect
export const early = Erc20(USDC).transfer(friend, amount).pipe(Tx.batch("atomic"), Tx.send);

// @ts-expect-error Call.read is gone: a call is run, or put at an address
export const gone = Call.read({ to: USDC, data: Erc20.balanceOf(me) });
