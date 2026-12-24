import { address, bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import * as Fn from "../../contract/Fn.ts";
import type { _ } from "../../internal/names.ts";

/** One call, as nearly every account takes it. What it reverts with comes out as it is. */
export const execute = Fn.payable<[target: _, value: _, data: _]>()("execute", {
  inputs: [address, uint256, bytes],
});
