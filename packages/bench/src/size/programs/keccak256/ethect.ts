// keccak-256 of a UTF-8 string, as hex.
import { Hash } from "@ethect/core";
import { MESSAGE } from "../constants.ts";

console.log(Hash.keccak256Utf8(MESSAGE));
