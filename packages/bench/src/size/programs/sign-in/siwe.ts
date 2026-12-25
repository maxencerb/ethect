import { BrowserProvider, type Eip1193Provider } from "ethers";
import { SiweMessage } from "siwe";
import { LOGIN } from "../../constants.ts";

declare const ethereum: Eip1193Provider;

const signer = await new BrowserProvider(ethereum).getSigner();
const message = new SiweMessage({
  ...LOGIN,
  address: signer.address,
  version: "1",
}).prepareMessage();
const signature = await signer.signMessage(message);
console.log({ message, signature });
