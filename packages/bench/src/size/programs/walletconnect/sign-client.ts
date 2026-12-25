import { SignClient } from "@walletconnect/sign-client";
import { APP, MESSAGE } from "../../constants.ts";

const client = await SignClient.init({ projectId: "a project id", metadata: APP });
const { uri, approval } = await client.connect({
  optionalNamespaces: {
    eip155: {
      chains: ["eip155:1"],
      methods: ["personal_sign", "eth_sendTransaction", "eth_signTypedData_v4"],
      events: ["accountsChanged", "chainChanged"],
    },
  },
});
console.log(uri);
const session = await approval();
const address = session.namespaces["eip155"]!.accounts[0]!.split(":")[2]!;
const text = new TextEncoder().encode(MESSAGE);
const message = `0x${[...text].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
void client
  .request({
    topic: session.topic,
    chainId: "eip155:1",
    request: { method: "personal_sign", params: [message, address] },
  })
  .then(console.log);
