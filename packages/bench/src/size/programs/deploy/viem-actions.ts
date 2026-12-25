import { createClient, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { deployContract, waitForTransactionReceipt } from "viem/actions";
import { mainnet } from "viem/chains";
import { BYTECODE, KEY, URL } from "../../constants.ts";

const abi = parseAbi(["constructor(string name, uint256 cap)"]);

const client = createClient({
  account: privateKeyToAccount(KEY),
  chain: mainnet,
  transport: http(URL),
});

const hash = await deployContract(client, { abi, bytecode: BYTECODE, args: ["Savings", 1_000n] });
const receipt = await waitForTransactionReceipt(client, { hash });
console.log(receipt.contractAddress);
