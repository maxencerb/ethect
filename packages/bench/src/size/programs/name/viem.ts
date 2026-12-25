import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";
import { URL } from "../../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
void client.getEnsAddress({ name: normalize("vitalik.eth") }).then(console.log);
