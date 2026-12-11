// The EIP-55 form of an address given in lowercase.
import { Address } from "@ethect/core";
import { ACCOUNT_LOWER } from "../constants.ts";

console.log(Address.checksum(Address.makeUnsafe(ACCOUNT_LOWER)));
