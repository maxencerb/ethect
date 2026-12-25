// ethers has no multicall: its provider puts the twenty requests in one HTTP request.
import { Contract, JsonRpcProvider } from "ethers";
import { ACCOUNT, TOKENS, URL } from "../../constants.ts";

const provider = new JsonRpcProvider(URL);
const abi = ["function balanceOf(address owner) view returns (uint256)"];
void Promise.all(
  TOKENS.map((token) => new Contract(token, abi, provider).getFunction("balanceOf")(ACCOUNT)),
).then(console.log);
