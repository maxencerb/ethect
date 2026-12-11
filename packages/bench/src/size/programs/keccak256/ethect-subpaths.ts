// The keccak256 program with the module imported from its own path (see get-balance).
import * as Hash from "@ethect/core/Hash";
import { MESSAGE } from "../constants.ts";

console.log(Hash.keccak256Utf8(MESSAGE));
