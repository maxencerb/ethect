// The checksum program with the module imported from its own path (see get-balance).
import * as Address from "@ethect/core/Address";
import { ACCOUNT_LOWER } from "../constants.ts";

console.log(Address.checksum(Address.makeUnsafe(ACCOUNT_LOWER)));
