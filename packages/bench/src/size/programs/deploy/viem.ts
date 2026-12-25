import { createWalletClient, http, parseAbi, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { BYTECODE, KEY, URL } from "../../constants.ts";

const abi = parseAbi(["constructor(string name, uint256 cap)"]);

const client = createWalletClient({
  account: privateKeyToAccount(KEY),
  chain: mainnet,
  transport: http(URL),
}).extend(publicActions);

const hash = await client.deployContract({ abi, bytecode: BYTECODE, args: ["Savings", 1_000n] });
const receipt = await client.waitForTransactionReceipt({ hash });
console.log(receipt.contractAddress);
