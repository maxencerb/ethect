/**
 * Ambire (ProviderController.ts): capabilities of the account keyed by its
 * checksummed address, for every chain; a batch on the chain it names, whose id
 * is that of the transaction it sent; a status looked up under the chain and the
 * account the app is on now.
 */
import { Effect } from "effect";
import * as Address from "../../primitives/Address.ts";
import type * as MockProvider from "../MockProvider.ts";
import {
  first,
  givenChains,
  held,
  hex,
  type Quirks,
  refusal,
  sendCallsOf,
  unasked,
  type Wallet,
} from "./shared.ts";

/** A number as ethers' `toBeHex` writes it: whole bytes, so `0x04ba11` and never `0x4ba11`. */
const toBeHex = (n: bigint) => {
  const digits = n.toString(16);
  return `0x${digits.length % 2 === 0 ? digits : `0${digits}`}`;
};

/** What the status of a batch has, as EIP-5792 writes it, of what a wallet writes its own way. */
interface Status {
  readonly status: number;
  readonly receipts: ReadonlyArray<{ readonly gasUsed: string; readonly blockNumber: string }>;
}

const handlers = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  /** What its activity keeps of a batch, by the hash of its transaction. */
  const ops = wallet.ops;
  /** Its answer when it finds nothing: the same for every id it cannot read. */
  const invalid = refusal(-32602, "invalid identifier passed");
  const { given, add } = givenChains(wallet);

  return [
    {
      method: "wallet_getCapabilities",
      respond: (params) =>
        Effect.gen(function* () {
          const address = first(params);
          if (typeof address !== "string") {
            return yield* refusal(-32602, "params is required but got []");
          }
          // The access check reads any case.
          const account = held(wallet, address);
          if (account === undefined) {
            return yield* refusal(
              4100,
              "The requested account and/or method has not been authorized by the user.",
            );
          }
          // The state of the account is kept under its checksummed address, and read by string:
          // under another case there is none, and nothing is supported.
          const state = address === Address.checksum(account);
          // Every chain it knows, whatever was asked.
          return Object.fromEntries(
            (yield* wallet.known).map((chainId) => {
              const status =
                state && !given.has(chainId) ? wallet.statusOf(account) : "unsupported";
              const capabilities = {
                atomicBatch: { supported: state },
                auxiliaryFunds: { supported: status !== "unsupported" },
                // a chain of a test has no bundler
                paymasterService: { supported: false },
                atomic: { status },
              };
              return [hex(chainId), capabilities];
            }),
          );
        }),
    },
    {
      method: "wallet_sendCalls",
      respond: (params) =>
        Effect.gen(function* () {
          // The app's id is not read, and neither is a capability it does not have.
          const { id: _, capabilities: __, ...request } = sendCallsOf(params);
          // No `from` is no account: its account lookup reads "undefined".
          const from = held(wallet, request["from"]);
          if (from === undefined) {
            return yield* refusal(
              4100,
              "This app asked to send a transaction from an account that isn't in your wallet.",
            );
          }
          // A batch runs on the chain it names, whichever the app is on.
          const chainId = Number(request["chainId"]);
          if (!(yield* wallet.known).includes(chainId)) {
            return yield* refusal(4901, "Transaction failed - unknown network");
          }
          const calls = (request["calls"] as ReadonlyArray<object>).map((call) => ({
            ...call,
            capabilities: undefined,
          }));
          const sent = yield* wallet.standard("wallet_sendCalls", [{ ...request, calls }]);
          const hash = (sent as { readonly id: string }).id;
          ops.set(hash, { from, chainId });
          return { id: `Transaction:${hash}` };
        }),
    },
    {
      method: "wallet_getCallsStatus",
      respond: (params) =>
        Effect.gen(function* () {
          const id = first(params);
          // An id it gave is a string: `Transaction:0x…`.
          if (typeof id !== "string" || !id) {
            return yield* refusal(-32602, "no identifier passed");
          }
          const [type, identifier, bundler] = id.split(":");
          if (identifier === undefined) return yield* invalid;
          if (!identifier) return yield* refusal(-32602, "no identifier passed");
          // Under the chain and the account the app is on now: after a switch, it knows none.
          const chainId = yield* wallet.chain;
          const op = ops.get(identifier);
          if (
            type !== "Transaction" ||
            op === undefined ||
            op.chainId !== chainId ||
            op.from !== wallet.accounts()[0]
          ) {
            return yield* invalid;
          }
          const { status, receipts } = (yield* wallet.standard("wallet_getCallsStatus", [
            identifier,
          ])) as Status;
          const [receipt] = receipts;
          // Pending, and failed off chain: the status alone.
          if (receipt === undefined) return { status };
          return {
            version: "2.0.0",
            id: { type, identifier, bundler },
            atomic: true,
            // In a block is 200, reverted or not: the receipt says which.
            status: 200,
            receipts: [
              {
                ...receipt,
                logs: [],
                chainId: hex(chainId),
                gasUsed: toBeHex(BigInt(receipt.gasUsed)),
                blockNumber: Number(receipt.blockNumber),
              },
            ],
          };
        }),
    },
    add,
  ];
};

/**
 * It lists what a page asked for by this method, and not what a connection gave
 * (ProviderController.ts).
 */
const permissions = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  let requested = false;
  return [
    unasked(wallet, (list) => {
      requested = true;
      return list;
    }),
    {
      method: "wallet_getPermissions",
      respond: (params) =>
        requested ? wallet.standard("wallet_getPermissions", params) : Effect.succeed([]),
    },
    {
      method: "wallet_revokePermissions",
      respond: (params) => {
        requested = false;
        return wallet.standard("wallet_revokePermissions", params);
      },
    },
  ];
};

export const ambire: Quirks = {
  // with `atomic: "none"`, a wallet with no EIP-5792 at all
  handlers: (wallet) => (wallet.atomic === "none" ? [] : handlers(wallet)),
  permissions,
  mismatch: {
    code: -32600,
    message: (asked, on) =>
      `The domain chainId (${asked}) does not match the current network chainId (${on})`,
  },
  isHeedless: true,
  missing: -32601,
  // there is one window, and its answer is for both
  connectingTwice: (first) => first,
  whenMoved: "stays",
  batchesElsewhere: true,
};
