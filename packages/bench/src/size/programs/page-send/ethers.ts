import { BrowserProvider, type Eip1193Provider } from "ethers";
import { TO } from "../../constants.ts";

declare const ethereum: Eip1193Provider;

const signer = await new BrowserProvider(ethereum).getSigner();
const sent = await signer.sendTransaction({ to: TO, value: 1n });
const receipt = await sent.wait();
console.log(receipt?.blockNumber);
