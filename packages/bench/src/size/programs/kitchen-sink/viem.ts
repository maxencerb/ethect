import {
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  publicActions,
  stringToBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";
import { ACCOUNT_LOWER, KEY, MESSAGE, PERMIT, TO, TOKENS, URL, USDC } from "../constants.ts";

const account = privateKeyToAccount(KEY);
const client = createWalletClient({ account, chain: mainnet, transport: http(URL) }).extend(
  publicActions,
);

const user = getAddress(ACCOUNT_LOWER);
const digest = keccak256(stringToBytes(MESSAGE));
const data = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [user] });
const balance = await client.getBalance({ address: user });
const tokens = await client.readContract({
  address: USDC,
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [user],
});
const balances = await client.multicall({
  contracts: TOKENS.map(
    (address) => ({ address, abi: erc20Abi, functionName: "balanceOf", args: [user] }) as const,
  ),
  allowFailure: false,
});
const head = await client.getBlockNumber();
const transfers = await client.getContractEvents({
  address: USDC,
  abi: erc20Abi,
  eventName: "Transfer",
  fromBlock: head - 100n,
});
const vitalik = await client.getEnsAddress({ name: normalize("vitalik.eth") });
const message = await account.signMessage({ message: MESSAGE });
const typed = await account.signTypedData(PERMIT);
const hash = await client.sendTransaction({ to: TO, value: 1n });
const receipt = await client.waitForTransactionReceipt({ hash });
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
