import {
  createClient,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  stringToBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  getBalance,
  getBlockNumber,
  getContractEvents,
  getEnsAddress,
  multicall,
  readContract,
  sendTransaction,
  waitForTransactionReceipt,
} from "viem/actions";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";
import { ACCOUNT_LOWER, KEY, MESSAGE, PERMIT, TO, TOKENS, URL, USDC } from "../constants.ts";

const account = privateKeyToAccount(KEY);
const client = createClient({ account, chain: mainnet, transport: http(URL) });

const user = getAddress(ACCOUNT_LOWER);
const digest = keccak256(stringToBytes(MESSAGE));
const data = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [user] });
const balance = await getBalance(client, { address: user });
const tokens = await readContract(client, {
  address: USDC,
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [user],
});
const balances = await multicall(client, {
  contracts: TOKENS.map(
    (address) => ({ address, abi: erc20Abi, functionName: "balanceOf", args: [user] }) as const,
  ),
  allowFailure: false,
});
const head = await getBlockNumber(client);
const transfers = await getContractEvents(client, {
  address: USDC,
  abi: erc20Abi,
  eventName: "Transfer",
  fromBlock: head - 100n,
});
const vitalik = await getEnsAddress(client, { name: normalize("vitalik.eth") });
const message = await account.signMessage({ message: MESSAGE });
const typed = await account.signTypedData(PERMIT);
const hash = await sendTransaction(client, { to: TO, value: 1n });
const receipt = await waitForTransactionReceipt(client, { hash });
console.log({
  user,
  digest,
  data,
  balance,
  tokens,
  balances,
  transfers: transfers.length,
  vitalik,
  message,
  typed,
  block: receipt.blockNumber,
});
