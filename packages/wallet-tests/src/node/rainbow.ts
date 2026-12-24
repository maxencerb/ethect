/**
 * Rainbow's own handler, the one its extension gives every request to. What it hands on (a prompt,
 * a chain to switch to, a request for a node) is done by a `TestWallet`.
 */
import { Effect } from "effect";
import { rainbow as extension } from "../extension/wallets/rainbow.ts";
import type { Batch, Handlers, Session } from "./handlers.ts";
import { sends } from "./imitations.ts";
import { type NodeWallet, testWallet } from "./Wallet.ts";

const META = { sender: { url: "https://example.com" } };

/** What it keeps of a receipt. */
const RECEIPT = [
  "blockHash",
  "blockNumber",
  "gasUsed",
  "logs",
  "status",
  "transactionHash",
] as const;

/** The errors its popup ends a prompt with have a name, by which they reach the app as they are. */
const named = (error: { readonly code: number; readonly message: string }) =>
  Object.assign(new Error(error.message), { code: error.code, name: "UserRejectedRequestError" });

export const rainbow = (code: Handlers): NodeWallet => ({
  name: "Rainbow's handler",
  real: extension.differs,
  differs: {
    ...sends,
    answers: {
      because: "It is the popup that signs, and this one refuses an account it does not hold.",
      facts: { anotherAccount: "refused: 4100" },
    },
  },
  make: (given) =>
    Effect.gen(function* () {
      const base = yield* testWallet(given, {});
      const ask = <A = never>(method: string, ...params: ReadonlyArray<unknown>) =>
        base.provider.request({ method, params: [...params] }) as Promise<A>;
      const known: Array<number> = [...given.knows];
      const upgraded = new Set<string>();
      const batches = new Map<string, Batch & { readonly hash?: string }>();

      /** The app, once it is connected. */
      let session: Session | null = null;
      base.provider.on("chainChanged", (chainId: string) => {
        if (session !== null) session = { ...session, chainId: Number(chainId) };
      });
      base.provider.on("accountsChanged", ([address]: ReadonlyArray<string>) => {
        if (session !== null) session = address === undefined ? null : { ...session, address };
      });
      /** What was started and not waited for: the answer goes after it. */
      let started: Promise<unknown> = Promise.resolve();

      const prompt = async ({ method, params }: { method: string; params: unknown }) => {
        const [request] = params as [never];
        switch (method) {
          case "eth_requestAccounts": {
            const [address]: ReadonlyArray<string> = await ask(method);
            session = { address: address!, chainId: Number(await ask("eth_chainId")) };
            return { address };
          }
          case "wallet_addEthereumChain":
            // The user says no: nothing comes back, and the handler makes an error of that.
            return ask(method, request).then(
              () => known.push(Number((request as { chainId: string }).chainId)),
              () => null,
            );
          case "wallet_sendCalls": {
            const { id, ...batch } = request as { id: string; from: string };
            const answer: { id: string } = await ask(method, batch);
            upgraded.add(batch.from.toLowerCase());
            batches.set(id, { ...batches.get(id)!, hash: answer.id });
            return { id };
          }
          case "eth_sendTransaction": {
            // Its popup sends on the chain it is on, whatever chain the transaction is for.
            const { chainId: _, ...transaction } = request as { readonly chainId?: string };
            return ask(method, transaction);
          }
          default:
            return ask(method, ...(params as ReadonlyArray<unknown>));
        }
      };

      let handle: Parameters<
        Parameters<Handlers["handleProviderRequest"]>[0]["providerRequestTransport"]["reply"]
      >[0];
      code.handleProviderRequest({
        providerRequestTransport: {
          reply: (handler) => {
            handle = handler;
          },
        },
        getFeatureFlags: () => ({ custom_rpc: true }),
        checkRateLimit: async () => undefined,
        getSupportedChainIds: () => known,
        getActiveSession: () => session,
        removeAppSession: () => {
          started = ask("wallet_revokePermissions", { eth_accounts: {} });
        },
        getChainNativeCurrency: () => ({ symbol: "ETH" }),
        getProvider: () => ({ send: (method, params) => ask(method, ...(params as [])) }),
        messengerProviderRequest: (request) =>
          prompt(request).catch((error) => Promise.reject(named(error))),
        onAddEthereumChain: ({ proposedChain }) => ({
          chainAlreadyAdded: known.includes(Number(proposedChain.chainId)),
        }),
        onSwitchEthereumChainNotSupported: () => undefined,
        onSwitchEthereumChainSupported: ({ proposedChain }) => {
          started = ask("wallet_switchEthereumChain", proposedChain);
        },
        getCapabilities: async ({ address, chainIds }) =>
          Object.fromEntries(
            chainIds.map((chainId) => {
              // It has a contract on the chains it came with, and on no other.
              const ready = upgraded.has(address.toLowerCase()) ? "supported" : "ready";
              const status = given.knows.includes(chainId) ? ready : "unsupported";
              return [chainId, { atomic: { status } }];
            }),
          ),
        getBatchByKey: async ({ id }) => {
          const batch = batches.get(id);
          if (batch?.hash === undefined) return undefined;
          const receipt = await ask<Record<(typeof RECEIPT)[number], unknown> | null>(
            "eth_getTransactionReceipt",
            batch.hash,
          );
          if (receipt === null) return { ...batch, status: 100 };
          return {
            ...batch,
            status: receipt.status === "0x1" ? 200 : 500,
            receipts: [Object.fromEntries(RECEIPT.map((field) => [field, receipt[field]]))],
          };
        },
        setBatch: (batch) => void batches.set(batch.id, batch),
      });

      let id = 0;
      return {
        picks: base.picks,
        provider: {
          on: (event, listener) => base.provider.on(event, listener),
          removeListener: (event, listener) => base.provider.removeListener(event, listener),
          request: async ({ method, params = [] }) => {
            id += 1;
            const request = JSON.parse(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
            const { error, result } = await handle(request, META);
            await started;
            if (error !== undefined) throw error;
            return result;
          },
        },
      };
    }),
});
