/**
 * What an operation needs to know of the chain. Each is one request to the node, whatever the
 * program piped around its own reads, and never kept: a nonce is read to be used.
 */
import { Effect } from "effect";
import { uint192, uint256 } from "../../abi/types/integers.ts";
import { address } from "../../abi/types/hex.ts";
import { direct } from "../../call/direct.ts";
import { readBy, unpiped } from "../../call/read.ts";
import * as Fn from "../../contract/Fn.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { abiError } from "../../internal/abiError.ts";
import { ask } from "../../internal/ask.ts";
import { chainOf } from "../../internal/chain.ts";
import type { _ } from "../../internal/names.ts";
import type * as Address from "../../primitives/Address.ts";
import { getBalance, getCode } from "../../rpc/namespaces/eth/state.ts";
import * as Transport from "../../transport/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";

export const getNonce = Fn.view<[sender: _, key: _]>()("getNonce", {
  inputs: [address, uint192],
  outputs: uint256,
});
export const balanceOf = Fn.view<[account: _]>()("balanceOf", {
  inputs: [address],
  outputs: uint256,
});

const read = readBy(direct);
const latest = { cache: false } as const;

/**
 * The next nonce of an account on one of its keys: the key is in the nonce, above its 64 low
 * bits. At the latest block, or at the one that is said.
 */
export const nonceOf = (
  { address, version }: EntryPoint,
  account: Address.Address,
  key: bigint,
  block?: bigint,
): Effect.Effect<bigint, AbiError | Transport.Error, Transport.Transport> =>
  key < 0n || key >= 1n << 192n
    ? Effect.fail(
        abiError("OutOfRange", `${key} is no key of a nonce: a key is from 0 to 2^192 - 1`),
      )
    : unpiped(
        read(getNonce(account, key).at(address), {
          ...latest,
          ...(block !== undefined && { block }),
        }),
      ).pipe(
        Effect.catchTags({
          // no contract there answers with nothing, and another one with a revert
          AbiError: () => noEntryPoint(version, address),
          RevertReason: () => noEntryPoint(version, address),
          RevertPanic: () => noEntryPoint(version, address),
          RevertUnknown: () => noEntryPoint(version, address),
        }),
      );

const noEntryPoint = (version: EntryPoint["version"], address: Address.Address) =>
  Transport.Transport.use((transport) =>
    Effect.fail(
      abiError(
        "NoData",
        `There is no entry point ${version} at ${address} on ${chainOf(transport)?.name ?? "this chain"}`,
      ),
    ),
  );

/**
 * What an account can pay its gas with: its ether, and what it left in the entry point.
 * `undefined` when the node does not say: it is read to explain a refusal, and nothing depends
 * on it.
 */
export const heldBy = (
  account: Address.Address,
  { address }: EntryPoint,
): Effect.Effect<bigint | undefined, never, Transport.Transport> =>
  Effect.all([ask(getBalance(account)), unpiped(read(balanceOf(account).at(address), latest))], {
    concurrency: "unbounded",
  }).pipe(
    Effect.map(([ether, deposit]) => ether + deposit),
    Effect.catch(() => Effect.succeed(undefined)),
  );

/** Whether there is code at an address, at the latest block or at the one that is said. */
export const isDeployed = (
  account: Address.Address,
  block?: bigint,
): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  Effect.map(ask(getCode(account, block)), (code) => code !== "0x");
