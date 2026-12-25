// Who signed a message, with a key. No node is asked.
import { Signature } from "@ethect/core";
import { MESSAGE, SIGNATURE } from "../../constants.ts";

console.log(Signature.recoverMessageResult(MESSAGE, SIGNATURE));
