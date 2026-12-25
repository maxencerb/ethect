/**
 * The reader that does not batch: each read is one request, an `eth_call` or,
 * for the state of the chain, the plain method that gives it.
 */
import { Effect, Exit } from "effect";
import { unknown } from "../contract/internal/revert.ts";
import type * as Revert from "../contract/Revert.ts";
import { ask } from "../internal/ask.ts";
import { blockAt, headerByNumber, numberOf } from "../internal/blockAt.ts";
import { chainId } from "../internal/chainId.ts";
import { decodeResult } from "../internal/codec.ts";
import { word } from "../internal/integer.ts";
import * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import { call } from "../rpc/namespaces/eth/execution.ts";
import { getBalance } from "../rpc/namespaces/eth/state.ts";
import { Transport } from "../transport/service.ts";
import type { Reader, Request } from "./Reader.ts";

/** A number as a function returns it: one word. */
const returned = (value: bigint | number): Hex.Hex => `0x${word(value)}`;

/** What `blockhash` gives for a block the chain does not have. */
const noHash = returned(0);

/**
 * The base fee of a block, from its header. A chain without a base fee has no
 * opcode for it: there, the getter reverts.
 */
export const baseFeeOf = ({
  baseFeePerGas,
}: {
  readonly baseFeePerGas?: bigint | undefined;
}): Exit.Exit<Hex.Hex, Revert.Unknown> =>
  baseFeePerGas === undefined ? Exit.fail(unknown("0x")) : Exit.succeed(returned(baseFeePerGas));

/**
 * The state of the chain, from the plain method that gives it, as the word a
 * getter of Multicall3 returns for it.
 */
const state = ({ block }: Request, asked: NonNullable<Request["state"]>) => {
  switch (asked._tag) {
    case "blockNumber":
      return Effect.map(numberOf(block), returned);
    case "chainId":
      return Effect.map(chainId, returned);
    case "balance":
      return Effect.map(ask(getBalance(asked.account, block)), returned);
    case "blockHash":
      return Effect.map(ask(headerByNumber(asked.block, false)), (found) => found?.hash ?? noHash);
    case "timestamp":
      return Effect.map(blockAt(block), (found) => returned(found.timestamp));
    case "gasLimit":
      return Effect.map(blockAt(block), (found) => returned(found.gasLimit));
    case "baseFee":
      return Effect.flatMap(blockAt(block), baseFeeOf);
  }
};

/** What a call offers for its gas, when it has to offer some. */
type Fee = { readonly maxFeePerGas?: bigint; readonly maxPriorityFeePerGas?: bigint };

/** What goes into an `eth_call` of a request. */
type Called = Pick<
  Request,
  "to" | "data" | "block" | "from" | "gas" | "stateOverride" | "blockOverride"
>;

/**
 * The params of a plain call, written here as the wire wants them: the library built the call,
 * with an `Address` and bytes it encoded, so the twenty fields of `TransactionRequest` and the
 * union of `BlockId` are not run through for it. Addresses go in EIP-55, as their schema writes
 * them. `data` goes as it is, as the schema sends it, once it is checked as the schema checks
 * it: the raw bytes of a call are the program's, and what is not hex is refused before
 * it is sent. Bytes the library wrote itself (`written`), as a multicall is, are not read again.
 * `undefined` for what is left to the schemas: data that is not hex, gas, a fee, an
 * override, and a block named by an object or by a number below zero, which they refuse.
 */
const plainParams = (
  { to, data, block, from, gas, stateOverride, blockOverride }: Called,
  fee: Fee,
  written: boolean,
): readonly [object, string] | undefined =>
  !(written || Hex.isHex(data)) ||
  gas !== undefined ||
  stateOverride !== undefined ||
  blockOverride !== undefined ||
  fee.maxFeePerGas !== undefined ||
  fee.maxPriorityFeePerGas !== undefined ||
  typeof block === "object" ||
  (typeof block === "bigint" && block < 0n)
    ? undefined
    : [
        {
          ...(from && { from: Address.checksum(from) }),
          ...(to && { to: Address.checksum(to) }),
          data,
        },
        typeof block === "bigint" ? `0x${block.toString(16)}` : block,
      ];

const decodeData = decodeResult(call.method, call.result);
const spanned = Effect.withSpan(call.method, { kind: "client" }, { captureStackTrace: false });

/**
 * The `eth_call` of a call the library built: its plain params written by hand, the others
 * encoded by `Eth.call`. Either way the answer is read as `Eth.call` reads it, in a span of the
 * same name. `written`: its data is hex the library wrote.
 */
export const ethCall = (called: Called, fee: Fee = {}, written = false) => {
  const plain = plainParams(called, fee, written);
  if (plain !== undefined) {
    return spanned(
      Effect.flatMap(
        Transport.use((transport) => transport.request(call.method, plain)),
        decodeData,
      ),
    );
  }
  const { to, data, block, from, gas, stateOverride, blockOverride } = called;
  return call(
    { data, ...(to && { to }), ...(from && { from }), ...(gas !== undefined && { gas }), ...fee },
    block,
    // a block override is the fourth param: the third is then sent, with nothing in it
    blockOverride === undefined ? stateOverride : (stateOverride ?? {}),
    blockOverride,
  );
};

/**
 * `eth_call`. A revert is the failure of the read, with the data the node gave
 * for it. `fee` is what the call offers for its gas, when it has to offer some.
 */
export const execute = (request: Request, fee: Fee = {}) =>
  ask(ethCall(request, fee)).pipe(
    Effect.catchReason("RpcError", "ExecutionReverted", (reverted) =>
      Effect.fail(unknown(reverted.data ?? "0x")),
    ),
  );

/**
 * One `eth_call` per read. The state of the chain is read with the plain method
 * that gives it, unless the read has an override: only a contract sees one, so
 * that read is the `eth_call` to its getter.
 */
export const direct: Omit<Reader, "read"> = {
  call: (request) =>
    request.state === undefined ||
    request.stateOverride !== undefined ||
    request.blockOverride !== undefined
      ? execute(request)
      : state(request, request.state),
};
