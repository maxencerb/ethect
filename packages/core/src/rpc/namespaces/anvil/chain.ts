/** `anvil_` methods that set the chain and the blocks to come. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const Null = Schema.Null;

/** Sets the chain id. */
export const setChainId = Method.make<[chainId: _]>()(
  "anvil_setChainId",
  [Quantity.numberSchema],
  Null,
);

/** Sets the address that receives block rewards. */
export const setCoinbase = Method.make<[address: _]>()(
  "anvil_setCoinbase",
  [Address.wireSchema],
  Null,
);

/** Sets the gas limit of the blocks to come. */
export const setBlockGasLimit = Method.make<[gasLimit: _]>()(
  "anvil_setBlockGasLimit",
  [Quantity.schema],
  Schema.Boolean,
);

/** Sets the lowest gas price the node accepts, in wei. Refused once EIP-1559 is active. */
export const setMinGasPrice = Method.make<[gasPrice: _]>()(
  "anvil_setMinGasPrice",
  [Quantity.schema],
  Null,
);

/** Sets the base fee of the next block, in wei. */
export const setNextBlockBaseFeePerGas = Method.make<[baseFeePerGas: _]>()(
  "anvil_setNextBlockBaseFeePerGas",
  [Quantity.schema],
  Null,
);

/** Sets the `prevRandao` of the next block. */
export const setNextBlockPrevRandao = Method.make<[prevRandao: _]>()(
  "anvil_setNextBlockPrevRandao",
  [Hash.schema],
  Null,
);

/** Sets the parent beacon block root of the next block. */
export const setNextBlockParentBeaconBlockRoot = Method.make<[root: _]>()(
  "anvil_setNextBlockParentBeaconBlockRoot",
  [Hash.schema],
  Null,
);
