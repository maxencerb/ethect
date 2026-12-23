import {
  Anvil,
  BundlerRpc,
  Debug,
  Eth,
  Evm,
  Net,
  PaymasterRpc,
  Txpool,
  Wallet,
  Web3,
} from "../../src/rpc.ts";
import * as Fixtures from "./fixtures.ts";

/** Every method this package defines, by wire name, with the variants of the overloaded ones. */
export const methods = Fixtures.definitions(
  Eth,
  Net,
  Web3,
  Anvil,
  Evm,
  Txpool,
  Debug,
  Wallet,
  BundlerRpc,
  PaymasterRpc,
);
