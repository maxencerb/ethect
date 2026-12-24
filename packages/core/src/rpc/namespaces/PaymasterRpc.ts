/**
 * What a paymaster service serves (ERC-7677): it pays for the operations of others, and gives
 * the fields that say so. The service of `@ethect/core/erc4337` that asks it is `Paymaster`.
 */
import { Schema } from "effect";
import type { _ } from "../../internal/names.ts";
import * as Address from "../../primitives/Address.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import * as Method from "../Method.ts";
import * as PaymasterData from "../shapes/bundler/PaymasterData.ts";
import * as UserOperation from "../shapes/bundler/UserOperation.ts";

// What the service asks for, in its own words: a policy, a token.
const Context = Schema.Record(Schema.String, Schema.Json);

/**
 * The paymaster's fields to estimate the gas of an operation with. A service that would not pay
 * for the operation says so here. `context` is what the service asks for, `{}` for nothing.
 */
export const getPaymasterStubData = Method.make<
  [operation: _, entryPoint: _, chainId: _, context: _]
>()(
  "pm_getPaymasterStubData",
  [UserOperation.unsignedSchema, Address.wireSchema, Quantity.numberSchema, Context],
  PaymasterData.stubSchema,
);

/**
 * The paymaster's fields to send an operation with. The service signs what it is shown: the gas
 * limits and the fees cannot change after it.
 */
export const getPaymasterData = Method.make<
  [operation: _, entryPoint: _, chainId: _, context: _]
>()(
  "pm_getPaymasterData",
  [UserOperation.unsignedSchema, Address.wireSchema, Quantity.numberSchema, Context],
  PaymasterData.schema,
);
