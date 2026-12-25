/**
 * Who sends, of what is simulated, priced and previewed: with `from` there for sure a node is
 * enough, and otherwise the signer is asked. `tsconfig.strict.json` checks this file with `strict`
 * alone too, where an optional field may be `undefined`: most applications are set up so.
 */
import { Erc20, type Address, type Signer, type Transport, Tx } from "@ethect/core";
import { Fee } from "@ethect/core/op-stack";
import type { Call } from "@ethect/core";
import type { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

declare const me: Address.Address;
declare const visitor: Address.Address | undefined;
declare const optional: { readonly from?: Address.Address };
declare const options: Tx.EstimateOptions;
const call = Erc20(me).transfer(me, 1n);
const gas = 21_000n;

type Node = Transport.Transport;
type Env = Node | Signer.Sender;
type Needs<T extends Effect.Effect<any, any, any>> = Effect.Services<T>;

// --- it is there for sure ----------------------------------------------------------------------
const given = [
  Tx.estimate(call, { from: me }),
  Tx.estimate(call, { from: me, fields: { gas } }),
  Tx.estimate(call, visitor === undefined ? { from: me } : { from: visitor, fields: [{ gas }] }),
  Tx.simulate(call, { from: me, method: "simulateV1" }),
  Tx.preview(call, { from: me, metadata: true }),
];
expectType<Same<Needs<(typeof given)[number]>, Node>>();
const charged = Fee.estimate(call, { from: me });
expectType<Same<Needs<typeof charged>, Node | Call.Reader>>();

// --- it may be missing: each of these needs the signer ----------------------------------------
const estimates = {
  none: Tx.estimate(call),
  piped: call.pipe(Tx.estimate),
  visitor: Tx.estimate(call, { from: visitor }),
  spread: Tx.estimate(call, { ...(visitor !== undefined && { from: visitor }) }),
  spreadOfTwo: Tx.estimate(call, { ...(visitor ? { from: visitor } : {}) }),
  chosen: Tx.estimate(call, visitor === undefined ? {} : { from: visitor }),
  optional: Tx.estimate(call, optional),
  options: Tx.estimate(call, options),
};
type Estimates = typeof estimates;
expectType<Same<{ [K in keyof Estimates]: Needs<Estimates[K]> }, Record<keyof Estimates, Env>>>();

const others = {
  simulated: Tx.simulate(call, { from: visitor }),
  simulatedOptional: Tx.simulate(call, optional),
  simulatedEither: Tx.simulate(call, visitor ? { from: visitor } : { block: 1n }),
  previewed: Tx.preview(call, { from: visitor }),
  previewedOptional: Tx.preview(call, optional),
};
type Others = typeof others;
expectType<Same<{ [K in keyof Others]: Needs<Others[K]> }, Record<keyof Others, Env>>>();
const fees = {
  visitor: Fee.estimate(call, { from: visitor }),
  optional: Fee.estimate(call, optional),
};
expectType<Same<Needs<(typeof fees)["visitor"]>, Env | Call.Reader>>();
expectType<Same<Needs<(typeof fees)["optional"]>, Env | Call.Reader>>();

// --- what is no option is refused, at any depth -------------------------------------------------
// @ts-expect-error `feilds`
Tx.estimate(call, { from: me, feilds: { gas } });
// @ts-expect-error `gaz`, beside a field that is one
Tx.estimate(call, { from: me, fields: { gas, gaz: 1n } });
// @ts-expect-error `form`
Tx.simulate(call, { form: me });
// @ts-expect-error `tiem`, in the block to pretend
Tx.simulate(call, { from: me, blockOverride: { number: 1n, tiem: 1n } });
// @ts-expect-error a preview has no method to choose
Tx.preview(call, { from: me, method: "simulateV1" });
// @ts-expect-error `form`
Fee.estimate(call, { form: me });
// @ts-expect-error a typed text is no address
Tx.estimate(call, { from: "0x12" });
