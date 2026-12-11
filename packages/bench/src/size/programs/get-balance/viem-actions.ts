// viem written to be shaken: a bare client, and the one action imported alone.
import { createClient, http } from "viem";
import { getBalance } from "viem/actions";
import { mainnet } from "viem/chains";
import { ACCOUNT, URL } from "../constants.ts";

const client = createClient({ chain: mainnet, transport: http(URL) });
void getBalance(client, { address: ACCOUNT }).then(console.log);
