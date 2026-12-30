/**
 * Multicall3: where it is, how several calls are asked of it as one, and the
 * override that places it where it is not deployed.
 *
 * Its functions are not definitions here: a definer cannot be called while
 * this module loads, since `Fn` is loaded after the reader that needs it.
 */
import { Exit, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters, encodeParameters } from "../../abi/codec/parameters.ts";
import { array } from "../../abi/types/array.ts";
import { bool } from "../../abi/types/elementary.ts";
import { address as target, bytes } from "../../abi/types/hex.ts";
import { tuple } from "../../abi/types/tuple.ts";
import { amongCalls } from "../../contract/internal/failedCall.ts";
import { unknown } from "../../contract/internal/revert.ts";
import { selectorOf, signatureOf } from "../../contract/internal/signature.ts";
import type * as Revert from "../../contract/Revert.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { failed } from "../../internal/abiError.ts";
import { runtime } from "../../internal/bytecode/Multicall3.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type { Request } from "../Reader.ts";

/** Where Multicall3 is deployed, on every chain that has it. */
export { MULTICALL3 as address } from "../../internal/addresses.ts";

/** `Call3[]`: the target of each call, whether it may fail, and its calldata. */
const calls = array(tuple([target, bool, bytes]));

/** `Result[]`: whether each call succeeded, and what it returned or reverted with. */
const results = array(tuple([bool, bytes]));

const aggregate3 = selectorOf(signatureOf("aggregate3", [calls]));

/** The calldata of `aggregate3`. Every call may fail: one that reverts fails only itself. */
export const aggregate = (
  requests: ReadonlyArray<Pick<Request, "to" | "data">>,
): Result.Result<Hex.Hex, AbiError> =>
  Result.map(
    // the types of `Abi` alone: they fail with an `AbiError`, never with an error of your own
    encodeParameters([calls], [requests.map(({ to, data }) => [to, true, data])]) as Result.Result<
      Uint8Array,
      AbiError
    >,
    (encoded) => Hex.concat([aggregate3, Hex.fromBytes(encoded)]),
  );

/**
 * What `aggregate3` returned for `count` calls, in order: the bytes each call
 * returned, or the data it reverted with. The aggregator writes the bytes of each call apart, so
 * the answer is read twice over at most: entries that share their bytes would each be a copy of them.
 */
export const outcomesOf = (
  data: Hex.Hex,
  count: number,
): Result.Result<ReadonlyArray<Exit.Exit<Hex.Hex, Revert.Unknown>>, AbiError> =>
  bytesOf(data).pipe(
    Result.flatMap(
      (returned) =>
        decodeParameters([results], returned, 2) as Result.Result<ReadonlyArray<unknown>, AbiError>,
    ),
    Result.flatMap(([decoded]) => {
      const outcomes = decoded as ReadonlyArray<readonly [boolean, Hex.Hex]>;
      return outcomes.length === count
        ? Result.succeed(
            outcomes.map(([success, bytes]) =>
              success ? Exit.succeed(bytes) : Exit.fail(amongCalls(unknown(bytes), count)),
            ),
          )
        : failed("InvalidData", `aggregate3: ${outcomes.length} answers to ${count} calls`);
    }),
  );

/** A read of the state of the chain is a call to the aggregator itself, wherever that one is. */
export const aimedAt = (at: Address.Address, request: Request): Request =>
  request.state === undefined ? request : { ...request, to: at };

/** The override that puts the code of Multicall3 at `at`, for the length of one `eth_call`. */
export const placedAt = (at: Address.Address): StateOverride.StateOverride => ({
  [at]: { code: runtime },
});

/**
 * The smallest call there is to the aggregator at `at`: `getChainId()`. Asked
 * to know whether a node takes the override that places it.
 */
export const probeOf = (at: Address.Address, block: BlockId.BlockId): Request => ({
  to: at,
  data: selectorOf("getChainId()"),
  block,
  batch: true,
});
