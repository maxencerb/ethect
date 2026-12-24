/**
 * Typed data, in a program that emits its declarations: structs, functions that take one, and
 * wrappers for any struct.
 */
import { Abi, Fn, Signer, TypedData } from "@ethect/core";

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
