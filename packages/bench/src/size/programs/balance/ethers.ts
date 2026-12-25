import { JsonRpcProvider } from "ethers";
import { ACCOUNT, URL } from "../../constants.ts";

void new JsonRpcProvider(URL).getBalance(ACCOUNT).then(console.log);
