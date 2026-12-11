import { AbiFunction } from "ox";
import { ACCOUNT, RESULT } from "../constants.ts";

const balanceOf = AbiFunction.from({
  type: "function",
  name: "balanceOf",
  stateMutability: "view",
  inputs: [{ name: "owner", type: "address" }],
  outputs: [{ name: "", type: "uint256" }],
});

const data = AbiFunction.encodeData(balanceOf, [ACCOUNT]);
const balance = AbiFunction.decodeResult(balanceOf, RESULT);
console.log({ data, balance });
