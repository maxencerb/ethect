import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { ACCOUNT, URL } from "../../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
void client.getBalance({ address: ACCOUNT }).then(console.log);
