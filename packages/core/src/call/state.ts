/**
 * The state of the chain, as calls. Read with others, they join the same
 * multicall and are answered at the same block. Read alone, they are the plain
 * `eth_` method.
 *
 * Each is a call of a getter of Multicall3, which says in `state` what it
 * reads: a reader that sends it alone asks the node directly. Each is a read as
 * any call is, an effect: `yield* Call.blockNumber`, or an entry of `Call.all`.
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       eth_call to Multicall3 aggregate3, with the other reads of the same window.
 *           Alone (Call.unbatched, Call.direct): eth_blockNumber, eth_getBalance, eth_getBlockByNumber
 * ```
 */
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address } from "../abi/types/hex.ts";
import { uint256 } from "../abi/types/integers.ts";
import { map } from "../abi/types/map.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import { address as multicall3 } from "./batching/multicall3.ts";
import type { Read, View } from "./Call.ts";
import type { OfState } from "./read.ts";
import { reads } from "./stateReads.ts";

/** The call of a getter of Multicall3, with the state it reads. */
const reading = <A>(data: View<A>["data"], state: OfState["state"]): Read<A> & OfState =>
  Object.assign(data.at(multicall3) as Read<A>, { state });

/** A chain id as a transport gives it: a `number`. */
const id = uint256.pipe(map({ decode: Number, encode: BigInt }));

const getBlockNumber = Fn.view()("getBlockNumber", { inputs: [], output: uint256 });
const getCurrentBlockTimestamp = Fn.view()("getCurrentBlockTimestamp", {
  inputs: [],
  output: uint256,
});
const getChainId = Fn.view()("getChainId", { inputs: [], output: id });
const getBasefee = Fn.view()("getBasefee", { inputs: [], output: uint256 });
const getCurrentBlockGasLimit = Fn.view()("getCurrentBlockGasLimit", {
  inputs: [],
  output: uint256,
});
const getEthBalance = Fn.view<[addr: _]>()("getEthBalance", {
  inputs: [address],
  output: uint256,
});
const getBlockHash = Fn.view<[blockNumber: _]>()("getBlockHash", {
  inputs: [uint256],
  output: bytes32,
});

/** Reads the number of the block the read is at. */
export const blockNumber: Read<bigint> = reading(getBlockNumber(), { _tag: "blockNumber", reads });

/** Reads the time of that block, in seconds. */
export const timestamp: Read<bigint> = reading(getCurrentBlockTimestamp(), {
  _tag: "timestamp",
  reads,
});

/** Reads the id of the chain. */
export const chainId: Read<number> = reading(getChainId(), { _tag: "chainId", reads });

/** Reads the base fee of that block, in wei per gas. It reverts on a chain that has none. */
export const baseFee: Read<bigint> = reading(getBasefee(), { _tag: "baseFee", reads });

/** Reads the gas limit of that block. */
export const gasLimit: Read<bigint> = reading(getCurrentBlockGasLimit(), {
  _tag: "gasLimit",
  reads,
});

/** Reads the ether an account holds, in wei. */
export const balance = (account: Address.Address): Read<bigint> =>
  reading(getEthBalance(account), { _tag: "balance", account, reads });

/** Reads the hash of a block, by its number. */
export const blockHash = (block: bigint): Read<Hash.Hash> =>
  reading(getBlockHash(block), { _tag: "blockHash", block, reads });
