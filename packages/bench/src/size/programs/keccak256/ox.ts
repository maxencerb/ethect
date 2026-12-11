import { Hash, Hex } from "ox";
import { MESSAGE } from "../constants.ts";

console.log(Hash.keccak256(Hex.fromString(MESSAGE)));
