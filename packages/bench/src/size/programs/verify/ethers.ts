import { verifyMessage } from "ethers";
import { MESSAGE, SIGNATURE } from "../../constants.ts";

console.log(verifyMessage(MESSAGE, SIGNATURE));
