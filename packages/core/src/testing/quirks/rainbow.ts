/**
 * Rainbow (provider 0.2.0, browser extension): EIP-5792 behind a remote flag,
 * every field of `wallet_sendCalls` required, and batches only through a
 * delegation. An account it cannot delegate gets -32004, its "method not
 * supported", where EIP-5792 says `unsupported`. A chain it does not know is
 * an invalid request, and one the user refuses to add is -32003. It batches on
 * no chain the app gave it.
 */
import { Effect } from "effect";
import type * as MockProvider from "../MockProvider.ts";
import {
  first,
  givenChains,
  held,
  type Quirks,
  refusal,
  refusedUpgrade,
  refusedWith,
  sendCallsOf,
  unknownChain,
  type Wallet,
  without,
} from "./shared.ts";

const handlers = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  const { given, add } = givenChains(wallet);
  const chains: ReadonlyArray<MockProvider.Handler> = [
    {
      method: "wallet_switchEthereumChain",
      respond: (params) =>
        Effect.flatMap(unknownChain(wallet, params), (unknown) =>
          unknown === undefined
            ? wallet.standard("wallet_switchEthereumChain", params)
            : refusal(-32600, "Chain Id not supported"),
        ),
    },
    {
      method: "wallet_addEthereumChain",
      respond: (params) =>
        Effect.catchIf(add.respond(params), refusedWith(4001), () =>
          refusal(-32003, "User rejected the request."),
        ),
    },
  ];
  // Its remote flag is off: the methods are there, and each says so.
  if (wallet.atomic === "none") {
    return [...chains, ...without(-32004, () => "EIP-5792 methods are not enabled")];
  }
  const undelegated = refusal(-32004, "Delegation not available: unsupported_keychain");
  return [
    ...chains,
    {
      method: "wallet_getCapabilities",
      respond: (params) => {
        const account = held(wallet, first(params));
        return account !== undefined && wallet.statusOf(account) === "unsupported"
          ? undelegated
          : Effect.map(wallet.standard("wallet_getCapabilities", params), (answer) =>
              Object.fromEntries(
                Object.entries(answer as Record<string, unknown>).map(([chainId, capabilities]) => [
                  chainId,
                  given.has(Number(chainId)) ? { atomic: { status: "unsupported" } } : capabilities,
                ]),
              ),
            );
      },
    },
    {
      method: "wallet_sendCalls",
      respond: (params) => {
        const request = sendCallsOf(params);
        const required = ["version", "chainId", "calls", "from"] as const;
        if (required.some((key) => !request[key]) || request["atomicRequired"] == null) {
          return refusal(-32602, "Invalid params");
        }
        const account = held(wallet, request["from"]);
        return account !== undefined && wallet.statusOf(account) === "unsupported"
          ? undelegated
          : refusedUpgrade(wallet.standard("wallet_sendCalls", params));
      },
    },
  ];
};

/** It gives the permission back, then answers an error (handleProviderRequest.ts). */
const permissions = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => [
  ...["wallet_getPermissions", "wallet_requestPermissions"].map((method) => ({
    method,
    respond: () => refusal(-32004, "Method not supported"),
  })),
  {
    method: "wallet_revokePermissions",
    respond: (params) =>
      Effect.andThen(wallet.standard("wallet_revokePermissions", params), refusal(-32603, "next")),
  },
];

export const rainbow: Quirks = {
  handlers,
  permissions,
  mismatch: { code: -32600, message: () => "Chain Id mismatch" },
  isHeedless: true,
  missing: -32004,
  // its user is asked again
  connectingTwice: (_first, next) => next,
  whenMoved: "follows",
  batchesElsewhere: false,
};
