/**
 * Rabby (rpcFlow.ts, controller.ts): a method with no handler is not found, and EIP-5792 has
 * none. Its 4902 reaches the app inside an internal error. It signs and sends for the account
 * it is on, and another one is an invalid param. A token its user took is answered with nothing.
 */
import { Effect } from "effect";
import type * as MockProvider from "../MockProvider.ts";
import {
  type Quirks,
  refusal,
  signerOf,
  signing,
  unasked,
  unknownChain,
  type Wallet,
  without,
} from "./shared.ts";

/** What it answers when what it is asked to sign names another chain than the one it is on. */
export const ELSEWHERE = "chainId should be same as current chainId";

/** Of the permissions, it gives the name of the method alone (controller.ts). */
const named = (list: unknown) =>
  Array.isArray(list) && list.length > 0 ? [{ parentCapability: "eth_accounts" }] : [];

const handlers = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => [
  ...without(-32601, (method) => `method [${method}] doesn't has corresponding handler`),
  {
    method: "wallet_watchAsset",
    respond: (params) => Effect.asVoid(wallet.standard("wallet_watchAsset", params)),
  },
  {
    method: "wallet_switchEthereumChain",
    respond: (params) =>
      Effect.gen(function* () {
        const asked = yield* unknownChain(wallet, params);
        if (asked !== undefined) {
          const message = `Unrecognized chain ID "${asked}". Try adding the chain using wallet_switchEthereumChain first.`;
          return yield* refusal(-32603, message, { originalError: { code: 4902, message } });
        }
        return yield* wallet.standard("wallet_switchEthereumChain", params);
      }),
  },
  ...signing.map((method) => ({
    method,
    respond: (params: unknown) => {
      const signer = signerOf(method, params);
      const [current] = wallet.accounts();
      return current !== undefined && String(signer).toLowerCase() !== current
        ? refusal(-32602, "from should be same as current address")
        : wallet.standard(method, params);
    },
  })),
];

const permissions = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => [
  unasked(wallet, named),
  {
    method: "wallet_getPermissions",
    respond: (params) => Effect.map(wallet.standard("wallet_getPermissions", params), named),
  },
];

export const rabby: Quirks = {
  handlers,
  permissions,
  mismatch: { code: -32602, message: () => ELSEWHERE },
  isHeedless: false,
  missing: -32601,
  connectingTwice: () => refusal(-32001, "Already processing connect. Please wait."),
  whenMoved: "stays",
  batchesElsewhere: false,
};
