/**
 * The `evm_` namespace: the names Ganache gave to driving a test node, as
 * anvil serves them. All but {@link mine} are an `anvil_` method under another
 * name.
 */
import { Schema } from "effect";
import * as Anvil from "./Anvil.ts";
import type { Codec } from "../../internal/codec.ts";
import { optional } from "../../internal/schema.ts";
import type { _ } from "../../internal/names.ts";
import * as Method from "../Method.ts";
import * as MineOptions from "../shapes/node/MineOptions.ts";

// A method under another name on the wire: the same params under the same
// names, the same result. The cast: `make` checks the order of params that
// may be left out, and those of a method that is made already hold.
const alias = <
  const Name extends string,
  Params extends ReadonlyArray<Codec>,
  Result extends Codec,
  Names extends ReadonlyArray<unknown>,
>(
  name: Name,
  { params, result }: Method.Method<string, Schema.Tuple<Params>, Result, Names>,
): Method.Method<Name, Schema.Tuple<Params>, Result, Names> =>
  Method.make()(name, params.elements as never, result) as Method.Method<Name, any, Result, Names>;

/** Mines blocks. The answer is always `0x0`: {@link mineDetailed} returns what was mined. */
export const mine = Method.make<[options?: _]>()(
  "evm_mine",
  [optional(MineOptions.schema)],
  Schema.String,
);

/** {@link Anvil.mineDetailed} under its `evm_` name. */
export const mineDetailed = alias("evm_mine_detailed", Anvil.mineDetailed);

/** {@link Anvil.setAutomine} under its `evm_` name. */
export const setAutomine = alias("evm_setAutomine", Anvil.setAutomine);

/** {@link Anvil.setIntervalMining} under its `evm_` name. */
export const setIntervalMining = alias("evm_setIntervalMining", Anvil.setIntervalMining);

/** {@link Anvil.setNonce} under its `evm_` name. */
export const setAccountNonce = alias("evm_setAccountNonce", Anvil.setNonce);

/** {@link Anvil.setBlockGasLimit} under its `evm_` name. */
export const setBlockGasLimit = alias("evm_setBlockGasLimit", Anvil.setBlockGasLimit);

/** {@link Anvil.increaseTime} under its `evm_` name. */
export const increaseTime = alias("evm_increaseTime", Anvil.increaseTime);

/** {@link Anvil.setTime} under its `evm_` name. */
export const setTime = alias("evm_setTime", Anvil.setTime);

/** {@link Anvil.setNextBlockTimestamp} under its `evm_` name. */
export const setNextBlockTimestamp = alias(
  "evm_setNextBlockTimestamp",
  Anvil.setNextBlockTimestamp,
);

/** {@link Anvil.snapshot} under its `evm_` name. */
export const snapshot = alias("evm_snapshot", Anvil.snapshot);

/** {@link Anvil.revert} under its `evm_` name. */
export const revert = alias("evm_revert", Anvil.revert);
