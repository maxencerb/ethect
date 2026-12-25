import { JsonRpcProvider } from "ethers";
import { URL } from "../../constants.ts";

void new JsonRpcProvider(URL).resolveName("vitalik.eth").then(console.log);
