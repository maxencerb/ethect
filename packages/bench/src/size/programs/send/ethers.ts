import { JsonRpcProvider, Wallet } from "ethers";
import { KEY, TO, URL } from "../../constants.ts";

const wallet = new Wallet(KEY, new JsonRpcProvider(URL));
const sent = await wallet.sendTransaction({ to: TO, value: 1n });
const receipt = await sent.wait();
console.log(receipt?.blockNumber);
