import { keccak256, stringToBytes } from "viem";
import { MESSAGE } from "../constants.ts";

console.log(keccak256(stringToBytes(MESSAGE)));
