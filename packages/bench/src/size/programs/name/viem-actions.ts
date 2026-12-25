import { createClient, http } from "viem";
import { getEnsAddress } from "viem/actions";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";
import { URL } from "../../constants.ts";

const client = createClient({ chain: mainnet, transport: http(URL) });
void getEnsAddress(client, { name: normalize("vitalik.eth") }).then(console.log);
