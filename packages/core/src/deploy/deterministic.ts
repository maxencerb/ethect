/** A deployment through the factory: its address is known before it is sent. */
import { Effect, Predicate, Result } from "effect";
import { refused } from "../abi/types/make.ts";
import * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import { Data as Bound, Write } from "../contract/internal/bound.ts";
import { nothing, type Outputs, TypeId } from "../contract/internal/function.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { failed } from "../internal/abiError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { functionOf, type Payability } from "./define.ts";
import { addressOf, AlreadyDeployed, factory } from "./explain.ts";

/**
 * A deployment at an address known before it is sent, the same on chains with the
 * {@link factory} and Ethereum's CREATE2. It is a call like any other: it goes in a batch,
 * takes `Tx.value`, and `Tx.simulate` gives the address.
 */
export interface Deterministic<
  out E,
  out M extends Payability = "nonpayable",
  out F = never,
> extends Call.Write<Address.Address, E | AlreadyDeployed, M, F> {
  readonly data: Fn.Data<Address.Address, E | AlreadyDeployed, M, F> & {
    readonly bytecode: string;
    /** The 32 bytes that tell apart two deployments of the same code. */
    readonly salt: Hex.Hex;
  };
}

/** What the factory returns: the 20 bytes of the address, with no padding. */
const address20: Outputs = {
  ...nothing,
  decode: (data) =>
    data.length === 42
      ? Result.succeed(data)
      : failed(
          "NoData",
          `The factory of deterministic deployments gave no address: this chain may not have it at ${factory}`,
        ),
};

/**
 * The same deployment through {@link factory}, with CREATE2: its address follows from the salt,
 * the bytecode and the arguments, and from nothing else. `msg.sender` in the constructor is then
 * the factory. A salt is 32 bytes, `Hash.keccak256Utf8("vault v1")`.
 */
export const deterministic =
  (salt: Hex.Hex) =>
  <E, M extends Payability, F>(deployment: Call.Creation<E, M, F>): Deterministic<E, M, F> => {
    const { fn, args, bytecode } = deployment.data;
    const { inputs, errors } = fn[TypeId];
    // a bytecode that is no text is refused by the inputs, which say why
    const code = Predicate.isString(bytecode) ? bytecode.slice(2) : "";
    const salted = functionOf(`${salt}${code}`, fn.mutability, {
      inputs: /^0x[0-9a-f]{64}$/i.test(salt)
        ? inputs
        : [refused(`A salt is 32 bytes of hex, not ${salt}`)],
      errors: [...errors, AlreadyDeployed],
      outputs: address20,
    });
    const data = Object.assign(new Bound(salted, args), { bytecode, salt });
    return new Write(factory, data, deployment.value) as never;
  };

/** Where a deterministic deployment puts its contract, whether it is there or not. No request. */
export const address = <F>(
  deployment: Deterministic<any, any, F>,
): Effect.Effect<Address.Address, AbiError | F> =>
  Effect.flatMap(Call.encode<F>(deployment), ({ data }) => addressOf(data));
