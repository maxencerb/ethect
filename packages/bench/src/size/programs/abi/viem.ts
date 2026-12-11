import { decodeFunctionResult, encodeFunctionData } from "viem";
import { ACCOUNT, RESULT } from "../constants.ts";

const abi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

const data = encodeFunctionData({ abi, functionName: "balanceOf", args: [ACCOUNT] });
const balance = decodeFunctionResult({ abi, functionName: "balanceOf", data: RESULT });
console.log({ data, balance });
