/**
 * MetaMask (eip-5792-middleware, transaction-controller): it batches only on
 * the chains of its signed EIP-7702 list. Anywhere else, several calls fail
 * with 5710 and the chain is left out of its capabilities. A chain the app gave
 * it holds none of its accounts, until the app asks for them again.
 */
import { Effect } from "effect";
import type * as MockProvider from "../MockProvider.ts";
import {
  alreadyAsking,
  givenChains,
  hex,
  type Quirks,
  refusal,
  refusedUpgrade,
  sendCallsOf,
  signing,
  type Wallet,
} from "./shared.ts";

const handlers = (
  wallet: Wallet,
  eip7702: ReadonlyArray<number>,
): ReadonlyArray<MockProvider.Handler> => {
  const { given, add } = givenChains(wallet);
  /** The answer of a request for an account, unless the chain the app is on has none of them. */
  const permitted = (method: string, params: unknown) =>
    Effect.flatMap(wallet.chain, (chainId) =>
      given.has(chainId)
        ? refusal(4100, "The requested account and/or method has not been authorized by the user.")
        : wallet.standard(method, params),
    );
  const own: ReadonlyArray<MockProvider.Handler> = [
    add,
    {
      method: "wallet_requestPermissions",
      respond: (params) =>
        Effect.tap(wallet.standard("wallet_requestPermissions", params), () =>
          Effect.sync(() => given.clear()),
        ),
    },
    ...signing.map((method) => ({
      method,
      respond: (params: unknown) => permitted(method, params),
    })),
  ];
  if (wallet.atomic === "none") return own;
  return [
    ...own,
    {
      method: "wallet_getCapabilities",
      respond: (params) =>
        Effect.map(wallet.standard("wallet_getCapabilities", params), (answer) =>
          Object.fromEntries(
            Object.entries(
              answer as Record<string, { readonly atomic?: { readonly status?: string } }>,
            )
              .filter(
                // a chain where it neither batches nor can upgrade the account is left out
                ([chainId, capabilities]) =>
                  eip7702.includes(Number(chainId)) &&
                  capabilities.atomic?.status !== "unsupported",
              )
              .map(([chainId, capabilities]) => [
                chainId,
                { ...capabilities, auxiliaryFunds: { supported: true } },
              ]),
          ),
        ),
    },
    {
      method: "wallet_sendCalls",
      respond: (params) =>
        Effect.gen(function* () {
          const { calls, chainId: asked } = sendCallsOf(params);
          const chainId = yield* wallet.chain;
          if (typeof asked === "string" && Number(asked) !== chainId) {
            return yield* refusal(
              -32602,
              `Chain ID must match the dApp selected network: Got ${asked}, expected ${hex(chainId)}`,
            );
          }
          // Atomic or not: several calls are an EIP-7702 batch, or nothing.
          if (Array.isArray(calls) && calls.length > 1 && !eip7702.includes(chainId)) {
            return yield* refusal(5710, `EIP-7702 not supported on chain: ${hex(chainId)}`);
          }
          return yield* refusedUpgrade(permitted("wallet_sendCalls", params));
        }),
    },
  ];
};

export const metamask: Quirks = {
  handlers: (wallet, { eip7702 = [] }) => handlers(wallet, eip7702),
  // it answers as the EIP writes it, and asks its user each time a page wants them
  permissions: () => [],
  mismatch: {
    code: -32603,
    message: (asked, on) => `Provided chainId "${asked}" must match the active chainId "${on}"`,
  },
  isHeedless: true,
  missing: -32601,
  connectingTwice: alreadyAsking,
  // 13.61.1 was seen to do another thing, which is not played here: it does not answer the switch while a
  // request is open, and sends that one on the chain it was made on
  whenMoved: "refused",
  batchesElsewhere: false,
};
