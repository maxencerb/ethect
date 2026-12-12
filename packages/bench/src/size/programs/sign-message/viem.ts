import { privateKeyToAccount } from "viem/accounts";
import { KEY, MESSAGE } from "../constants.ts";

const account = privateKeyToAccount(KEY);
console.log(await account.signMessage({ message: MESSAGE }));
