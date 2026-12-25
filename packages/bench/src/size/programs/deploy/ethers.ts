import { ContractFactory, JsonRpcProvider, Wallet } from "ethers";
import { BYTECODE, KEY, URL } from "../../constants.ts";

const factory = new ContractFactory(
  ["constructor(string name, uint256 cap)"],
  BYTECODE,
  new Wallet(KEY, new JsonRpcProvider(URL)),
);
const savings = await factory.deploy("Savings", 1_000n);
await savings.waitForDeployment();
console.log(await savings.getAddress());
