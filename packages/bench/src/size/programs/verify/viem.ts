import { recoverMessageAddress } from "viem";
import { MESSAGE, SIGNATURE } from "../../constants.ts";

console.log(await recoverMessageAddress({ message: MESSAGE, signature: SIGNATURE }));
