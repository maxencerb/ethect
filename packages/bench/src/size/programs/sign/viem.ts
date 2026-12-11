import { privateKeyToAccount } from "viem/accounts";
import { MESSAGE, KEY, PERMIT } from "../constants.ts";

const account = privateKeyToAccount(KEY);
const message = await account.signMessage({ message: MESSAGE });
const typed = await account.signTypedData(PERMIT);
console.log({ message, typed });
