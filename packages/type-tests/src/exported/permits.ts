/**
 * Typed data and permits, in a program that emits its declarations: structs, functions that take
 * one, wrappers for any struct, and what `Permit` gives.
 */
import { Abi, Fn, Permit, Signer, TypedData } from "@ethect/core";
import { Effect } from "effect";

// --- declared -----------------------------------------------------------------------
export const Item = TypedData.make("Item", { token: Abi.address, amount: Abi.uint256 });
export const Order = TypedData.make("Order", {
  maker: Abi.address,
  first: Item,
  rest: Abi.array(Item),
  expiry: Abi.uint48,
});
export const fill = Fn.nonpayable()("fill", { inputs: [Order, Abi.bytes] });

// --- for any struct ------------------------------------------------------------------
export const batchOf = <A>(item: TypedData.Struct<A>) =>
  TypedData.make("Batch", { items: Abi.array(item) });
export const signing =
  <A>(struct: TypedData.Struct<A>, domain: TypedData.Domain) =>
  (message: A) =>
    Signer.signTypedData(struct({ domain, message }));
export const taking = <A>(struct: TypedData.Struct<A>) =>
  Fn.nonpayable()("take", { inputs: [struct, Abi.bytes] });

// --- permits ------------------------------------------------------------------------
export const { prepare, sign, call, typedData, Unsupported, DeadlineError } = Permit;
export const allow = (allowance: Permit.Allowance & Permit.Until) =>
  Effect.gen(function* () {
    const signed = yield* Permit.sign(yield* Permit.prepare(allowance));
    return { signed, call: Permit.call(signed) };
  });
export const forAnHour = (allowance: Permit.Allowance) =>
  Permit.prepare({ ...allowance, expiresIn: "1 hour" });
export const orNothing = (allowance: Permit.Allowance & Permit.Until) =>
  Effect.catchTag(allow(allowance), "PermitUnsupported", ({ reason, token }) =>
    Effect.succeed({ reason, token }),
  );
