/**
 * Safe{Wallet} over WalletConnect (SafeWalletProvider): the account is a contract, and what it
 * answers is the hash its owners sign, which no node knows. The transaction that runs the calls
 * is in `wallet_getCallsStatus`, once it is sent. Here its owners have all signed at once.
 */
import { Effect } from "effect";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as MockProvider from "../MockProvider.ts";
import {
  alreadyAsking,
  first,
  hex,
  type Quirks,
  refusal,
  sendCallsOf,
  type Wallet,
} from "./shared.ts";

const handlers = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  /** What was asked for, by the hash the owners sign. */
  const proposed = new Map<string, { readonly hash: Hash.Hash; readonly calls: number }>();
  /** Any failure it gives no code. */
  const failed = (message: string) => refusal(-32000, message);
  const propose = (from: unknown, hash: Hash.Hash, calls: number) => {
    const safeTxHash = Hash.keccak256Utf8(`${String(from)}:${proposed.size}`);
    proposed.set(safeTxHash, { hash, calls });
    return safeTxHash;
  };
  /** Its one account, compared as text: another case is another account. */
  const isSafe = (address: unknown) =>
    wallet.accounts().some((account) => address === Address.checksum(account));

  return [
    {
      method: "wallet_getCapabilities",
      respond: (params) =>
        Effect.map(wallet.chain, (chainId) =>
          isSafe(first(params))
            ? {
                [hex(chainId)]: {
                  atomicBatch: { supported: true },
                  atomic: { status: "supported" },
                },
              }
            : {},
        ),
    },
    {
      method: "eth_sendTransaction",
      respond: (params) =>
        Effect.gen(function* () {
          const { to, data, value } = sendCallsOf(params);
          // Its owners decide the rest: a nonce, or fees, are not read.
          const from = wallet.accounts()[0]!;
          const sent = yield* wallet.standard("eth_sendTransaction", [{ from, to, data, value }]);
          const hash = sent as Hash.Hash;
          yield* wallet.follow(hash, from);
          return propose(from, hash, 1);
        }),
    },
    {
      method: "wallet_sendCalls",
      respond: (params) =>
        Effect.gen(function* () {
          const { id: _, ...request } = sendCallsOf(params);
          const chainId = yield* wallet.chain;
          if (request["chainId"] !== hex(chainId)) {
            return yield* failed(`Safe is not on chain ${chainId}`);
          }
          if (!isSafe(request["from"])) return yield* failed("Invalid from address");
          const { calls, from } = request;
          // Its id is the hash its owners sign: the app's own is not read.
          const sent = yield* wallet.standard("wallet_sendCalls", [request]);
          const { id } = sent as { readonly id: Hash.Hash };
          return { id: propose(from, id, Array.isArray(calls) ? calls.length : 1) };
        }),
    },
    {
      method: "wallet_getCallsStatus",
      respond: (params) =>
        Effect.gen(function* () {
          const id = first(params);
          const known = typeof id === "string" ? proposed.get(id) : undefined;
          if (known === undefined) return yield* failed("Transaction not found");
          const status = yield* wallet.standard("wallet_getCallsStatus", [known.hash]);
          const { receipts, ...rest } = status as {
            readonly receipts: ReadonlyArray<unknown>;
          };
          // No receipt while it waits, and one per call afterwards: the same one.
          return receipts.length === 0
            ? { ...rest, id }
            : { ...rest, id, receipts: Array.from({ length: known.calls }, () => receipts[0]) };
        }),
    },
  ];
};

/** It has none, nor a list of tokens: its node is asked, and what that says has no code. */
const permissions = (): ReadonlyArray<MockProvider.Handler> =>
  [
    "wallet_getPermissions",
    "wallet_requestPermissions",
    "wallet_revokePermissions",
    "wallet_watchAsset",
  ].map((method) => ({
    method,
    respond: () => refusal(-32000, `unsupported operation (${method})`),
  }));

export const safe: Quirks = {
  handlers,
  permissions,
  isHeedless: false,
  missing: -32000,
  connectingTwice: alreadyAsking,
  whenMoved: "refused",
  batchesElsewhere: false,
};
