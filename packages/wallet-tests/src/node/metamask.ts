/**
 * MetaMask's own handlers of EIP-5792, of signatures and of transactions, on the engine it runs
 * them in. They are given an account of its first phrase, and what they hand on (a prompt, a
 * transaction to send) is done by a `TestWallet`: so are the methods whose handlers MetaMask does
 * not publish, which are those of accounts, permissions and chains.
 */
import { TestWallet } from "@ethect/core/testing";
import { Effect } from "effect";
import { metamask as extension } from "../extension/wallets/metamask.ts";
import { accounts } from "../suite/chains.ts";
import type { BatchSupportRequest, Handlers, Messenger, Middleware } from "./handlers.ts";
import { type NodeWallet, testWallet } from "./Wallet.ts";

type Hex = `0x${string}`;
const hex = (id: number): Hex => `0x${id.toString(16)}`;

/** The chains of its EIP-7702 list, as many as the suite has. */
const BATCHES: ReadonlyArray<string> = [hex(8453)];

const ORIGIN = "https://example.com";

/** A transaction as its controller keeps it. */
interface Transaction {
  readonly batchId: Hex;
  readonly chainId: Hex;
  readonly hash: Hex;
  status: "submitted" | "confirmed" | "failed";
  txReceipt?: { readonly status: Hex };
}

export const metamask = (code: Handlers): NodeWallet => ({
  name: "MetaMask's handlers",
  real: extension.differs,
  differs: {},
  make: (given) =>
    Effect.gen(function* () {
      const base = yield* testWallet(given, {
        like: { ...TestWallet.profiles.metamask, eip7702: [8453] },
      });
      const ask = <A = never>(method: string, ...params: ReadonlyArray<unknown>) =>
        base.provider.request({ method, params: [...params] }) as Promise<A>;
      const known = given.knows.map(hex);
      const transactions: Array<Transaction> = [];
      const upgraded = new Set<string>();
      let sent = 0;

      const supports = async ({ address, chainIds }: BatchSupportRequest) =>
        chainIds
          .filter((chainId) => BATCHES.includes(chainId.toLowerCase()))
          .map((chainId) => ({
            chainId,
            isSupported: upgraded.has(address.toLowerCase()),
            delegationAddress: upgraded.has(address.toLowerCase()) ? accounts[1] : undefined,
            upgradeContractAddress: accounts[1],
          }));

      const parts: Record<string, (...args: ReadonlyArray<never>) => unknown> = {
        "NetworkController:getNetworkClientById": (chainId: Hex) => ({
          configuration: { chainId },
        }),
        "NetworkController:getState": () => ({
          networkConfigurationsByChainId: Object.fromEntries(known.map((id) => [id, {}])),
        }),
        "AccountsController:getState": () => ({
          internalAccounts: {
            accounts: Object.fromEntries(
              accounts.map((address) => [
                address,
                { address, metadata: { keyring: { type: "HD Key Tree" } } },
              ]),
            ),
          },
        }),
        "PreferencesController:getState": () => ({ useTransactionSimulations: true }),
        "SentinelApiService:getNetworks": async () => ({}),
        "TransactionController:getState": () => ({ transactions }),
        "TransactionController:isAtomicBatchSupported": supports,
      };
      const messenger: Messenger = {
        call: (name, ...args) => {
          const part = parts[name];
          if (part === undefined) throw new Error(`Nothing answers ${name}`);
          return part(...args);
        },
      };

      const getPermittedAccountsForOrigin = (): Promise<ReadonlyArray<string>> =>
        ask("eth_accounts");
      const never = () => false;
      const submitted = async (batchId: Hex, hash: Hex) => {
        transactions.push({
          batchId,
          chainId: await ask("eth_chainId"),
          hash,
          status: "submitted",
        });
      };
      /** Where each transaction stands: it follows them, and keeps no receipt of a failed one. */
      const follow = async () => {
        for (const one of transactions) {
          if (one.status !== "submitted") continue;
          const receipt = await ask<NonNullable<Transaction["txReceipt"]> | null>(
            "eth_getTransactionReceipt",
            one.hash,
          );
          if (receipt === null) continue;
          one.status = receipt.status === "0x1" ? "confirmed" : "failed";
          if (one.status === "confirmed") one.txReceipt = receipt;
        }
      };

      const batching: Middleware = async ({ request, next }) => {
        const asked = { ...request, networkClientId: await ask("eth_chainId"), origin: ORIGIN };
        const response: { result?: unknown } = {};
        switch (request.method) {
          case "wallet_getCapabilities":
            await code.walletGetCapabilities(asked, response, {
              getPermittedAccountsForOrigin,
              getCapabilities: (address, chainIds) =>
                code.getCapabilities(
                  {
                    getDismissSmartAccountSuggestionEnabled: never,
                    getIsSmartTransaction: never,
                    isRelaySupported: async () => false,
                    getSendBundleSupportedChains: async () => ({}),
                  },
                  messenger,
                  address,
                  chainIds,
                ),
            });
            break;
          case "wallet_sendCalls":
            await code.walletSendCalls(asked, response, {
              getPermittedAccountsForOrigin,
              processSendCalls: (params, req) =>
                code.processSendCalls(
                  {
                    getPermittedAccountsForOrigin,
                    addTransaction: async (tx, { batchId }) =>
                      submitted(batchId, await ask("eth_sendTransaction", tx)),
                    addTransactionBatch: async ({ from, transactions: calls }) => {
                      const batch = {
                        version: "2.0.0",
                        chainId: await ask("eth_chainId"),
                        atomicRequired: true,
                        from,
                        calls: calls.map((call) => call.params),
                      };
                      const { id }: { id: Hex } = await ask("wallet_sendCalls", batch);
                      upgraded.add(from.toLowerCase());
                      sent += 1;
                      const batchId: Hex = `0x${String(sent).padStart(32, "0")}`;
                      await submitted(batchId, id);
                      return { batchId };
                    },
                    getDismissSmartAccountSuggestionEnabled: never,
                    isAtomicBatchSupported: supports,
                    validateSecurity: async () => undefined,
                    isAuxiliaryFundsSupported: () => true,
                  },
                  messenger,
                  params,
                  req,
                ),
            });
            break;
          case "wallet_getCallsStatus":
            await follow();
            await code.walletGetCallsStatus(asked, response, {
              getCallsStatus: async (id) => code.getCallsStatus(messenger, id),
            });
            break;
          default:
            return next();
        }
        return response.result;
      };

      const signing = code.createWalletMiddleware({
        getAccounts: getPermittedAccountsForOrigin,
        getNetworkClientById: (chainId) => ({ configuration: { chainId } }),
        processTransaction: (tx) => ask("eth_sendTransaction", tx),
        processPersonalMessage: ({ data, from }) => ask("personal_sign", data, from),
        processTypedMessageV4: ({ data, from }) => ask("eth_signTypedData_v4", from, data),
      });

      const rest: Middleware = async ({ request }) => {
        const answer = await base.provider.request(request as never);
        if (request.method === "wallet_addEthereumChain") {
          const [{ chainId }] = request.params as [{ chainId: Hex }];
          if (!known.includes(chainId)) known.push(chainId);
        }
        return answer ?? null;
      };

      const server = new code.JsonRpcServer({ middleware: [batching, signing, rest] });
      let id = 0;
      return {
        picks: base.picks,
        provider: {
          on: (event, listener) => base.provider.on(event, listener),
          removeListener: (event, listener) => base.provider.removeListener(event, listener),
          request: async ({ method, params = [] }) => {
            id += 1;
            const networkClientId: string = await ask("eth_chainId");
            const { error, result } = await server.handle(
              // As it goes to the background of the extension: by JSON.
              JSON.parse(JSON.stringify({ jsonrpc: "2.0", id, method, params })),
              { context: { origin: ORIGIN, networkClientId } },
            );
            if (error !== undefined) throw error;
            return result;
          },
        },
      };
    }),
});
