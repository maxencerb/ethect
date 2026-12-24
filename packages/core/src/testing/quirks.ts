/**
 * What each profile of `TestWallet` answers in its own way, as read in the
 * files `profiles.ts` cites: handlers put before those of a wallet that answers
 * as the EIPs write it, which answers everything else.
 *
 * Params come as the app sent them, and answers go as the wallet sends them:
 * nothing here is written through ethect's schemas.
 */
import { Effect } from "effect";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as MockProvider from "./MockProvider.ts";
import type { Options, Profile } from "./TestWallet.ts";

type Failure = MockProvider.Failure;
type Atomic = NonNullable<Options["atomic"]>;

/** What a profile reads of the wallet it changes. */
export interface Wallet {
  /** What `atomic` says, for the wallet as a whole. */
  readonly atomic: Atomic;
  /** The accounts the page may read now, the first being the one the app is connected with. */
  readonly accounts: () => ReadonlyArray<Address.Address>;
  /** The chain it is on. */
  readonly chain: Effect.Effect<number, Failure>;
  /** The chains it knows. */
  readonly known: Effect.Effect<ReadonlyArray<number>, Failure>;
  /** What it says of batches for an account: one that agreed to an upgrade has it. */
  readonly statusOf: (account: Address.Address) => Atomic;
  /** Where a transaction stands, on the node. */
  readonly standing: (
    hash: Hash.Hash,
  ) => Effect.Effect<Receipt.Receipt | "pending" | "dropped", Failure>;
  /** Has `wallet_getCallsStatus` know a transaction of an account as a batch, whose id is its hash. */
  readonly follow: (hash: Hash.Hash, from: Address.Address) => Effect.Effect<void, Failure>;
  /** The batches it sent, by the hash of their transaction: those of before a reload are there. */
  readonly ops: Map<string, { readonly from: Address.Address; readonly chainId: number }>;
  /** What a wallet that answers as EIP-5792 writes it answers. */
  readonly standard: (method: string, params: unknown) => Effect.Effect<unknown, unknown>;
}

const refusal = (code: number, message: string): Effect.Effect<never, Failure> =>
  Effect.fail({ code, message });

const hex = (n: number | bigint) => `0x${n.toString(16)}`;

/** A number as ethers' `toBeHex` writes it: whole bytes, so `0x04ba11` and never `0x4ba11`. */
const toBeHex = (n: bigint) => {
  const digits = n.toString(16);
  return `0x${digits.length % 2 === 0 ? digits : `0${digits}`}`;
};

/** The first param, as the app sent it. */
const first = (params: unknown): unknown => (Array.isArray(params) ? params[0] : undefined);

/** The fields of a request that is one object, as the app sent them: `wallet_sendCalls`. */
const sendCallsOf = (params: unknown): Readonly<Record<string, unknown>> => {
  const request = first(params);
  return typeof request === "object" && request !== null
    ? (request as Record<string, unknown>)
    : {};
};

/** The account a param names, read in any case, when the wallet holds it. */
const held = (wallet: Wallet, address: unknown) =>
  typeof address === "string"
    ? wallet.accounts().find((account) => account === address.toLowerCase())
    : undefined;

/** The three methods of EIP-5792, each refused with `code`. */
const without = (code: number, message: (method: string) => string) =>
  ["wallet_getCapabilities", "wallet_sendCalls", "wallet_getCallsStatus"].map(
    (method): MockProvider.Handler => ({
      method,
      respond: () => refusal(code, message(method)),
    }),
  );

/**
 * Ambire (ProviderController.ts): capabilities of the account keyed by its
 * checksummed address, for every chain; a batch whose id is that of the
 * transaction it sent; a status looked up under the chain and the account the
 * app is on now.
 */
const ambire = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  /** What its activity keeps of a batch, by the hash of its transaction. */
  const ops = wallet.ops;
  /** Its answer when it finds nothing: the same for every id it cannot read. */
  const invalid = refusal(-32602, "invalid identifier passed");

  return [
    {
      method: "wallet_getCapabilities",
      respond: (params) =>
        Effect.gen(function* () {
          const asked = first(params);
          if (typeof asked !== "string") {
            return yield* refusal(-32602, "params is required but got []");
          }
          // The access check reads any case.
          const account = held(wallet, asked);
          if (account === undefined) {
            return yield* refusal(
              4100,
              "The requested account and/or method has not been authorized by the user.",
            );
          }
          // The state of the account is kept under its checksummed address, and read by string.
          if (asked !== Address.checksum(account)) {
            return yield* refusal(-32602, `account with address ${asked} does not exist`);
          }
          const status = wallet.statusOf(account);
          // Every chain it knows, whatever was asked.
          return Object.fromEntries(
            (yield* wallet.known).map((chainId) => [
              hex(chainId),
              {
                atomicBatch: { supported: true },
                auxiliaryFunds: { supported: status !== "unsupported" },
                // a chain of a test has no bundler
                paymasterService: { supported: false },
                atomic: { status },
              },
            ]),
          );
        }),
    },
    {
      method: "wallet_sendCalls",
      respond: (params) =>
        Effect.gen(function* () {
          const { id: _, ...request } = sendCallsOf(params);
          // No `from` is no account: its account lookup reads "undefined".
          const from = held(wallet, request["from"]);
          if (from === undefined) {
            return yield* refusal(
              4100,
              "This app asked to send a transaction from an account that isn't in your wallet.",
            );
          }
          // Its id is that of the transaction it sent: the app's own is not read.
          const sent = yield* wallet.standard("wallet_sendCalls", [request]);
          const hash = (sent as { readonly id: string }).id;
          ops.set(hash, { from, chainId: Number(request["chainId"]) });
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
          const standing = yield* wallet.standing(identifier as Hash.Hash);
          // Pending, and failed off chain: the status alone.
          if (standing === "pending") return { status: 100 };
          if (standing === "dropped") return { status: 400 };
          return {
            version: "2.0.0",
            id: { type, identifier, bundler },
            atomic: true,
            // In a block is 200, reverted or not: the receipt says which.
            status: 200,
            receipts: [
              {
                logs: [],
                status: standing.status === "reverted" ? "0x0" : "0x1",
                chainId: hex(chainId),
                blockHash: standing.blockHash,
                gasUsed: toBeHex(standing.gasUsed),
                blockNumber: Number(standing.blockNumber),
                transactionHash: standing.transactionHash,
              },
            ],
          };
        }),
    },
  ];
};

/**
 * MetaMask (eip-5792-middleware, transaction-controller): it batches only on
 * the chains of its signed EIP-7702 list. Anywhere else, several calls fail
 * with 5710 and the chain is left out of its capabilities.
 */
const metamask = (
  wallet: Wallet,
  eip7702: ReadonlyArray<number>,
): ReadonlyArray<MockProvider.Handler> => [
  {
    method: "wallet_getCapabilities",
    respond: (params) =>
      Effect.map(wallet.standard("wallet_getCapabilities", params), (answer) =>
        Object.fromEntries(
          Object.entries(
            answer as Record<string, { readonly atomic?: { readonly status?: string } }>,
          ).filter(
            // a chain where it neither batches nor can upgrade the account is left out
            ([chainId, capabilities]) =>
              eip7702.includes(Number(chainId)) && capabilities.atomic?.status !== "unsupported",
          ),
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
        return yield* wallet.standard("wallet_sendCalls", params);
      }),
  },
];

/**
 * Rainbow (provider 0.2.0, browser extension): EIP-5792 behind a remote flag,
 * every field of `wallet_sendCalls` required, and batches only through a
 * delegation. An account it cannot delegate gets -32004, its "method not
 * supported", where EIP-5792 says `unsupported`.
 */
const rainbow = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  // Its remote flag is off: the methods are there, and each says so.
  if (wallet.atomic === "none") return without(-32004, () => "EIP-5792 methods are not enabled");
  const undelegated = refusal(-32004, "Delegation not available: unsupported_keychain");
  return [
    {
      method: "wallet_getCapabilities",
      respond: (params) => {
        const account = held(wallet, first(params));
        return account !== undefined && wallet.statusOf(account) === "unsupported"
          ? undelegated
          : wallet.standard("wallet_getCapabilities", params);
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
          : wallet.standard("wallet_sendCalls", params);
      },
    },
  ];
};

/**
 * Rabby: a method with no handler is not found (rpcFlow.ts), and EIP-5792 has none. A token its
 * user took is answered with nothing (controller.ts).
 */
const rabby = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => [
  ...without(-32601, (method) => `method [${method}] doesn't has corresponding handler`),
  {
    method: "wallet_watchAsset",
    respond: (params) => Effect.asVoid(wallet.standard("wallet_watchAsset", params)),
  },
];

/**
 * Safe{Wallet} over WalletConnect (SafeWalletProvider): the account is a contract, and what it
 * answers is the hash its owners sign, which no node knows. The transaction that runs the calls
 * is in `wallet_getCallsStatus`, once it is sent. Here its owners have all signed at once.
 */
const safe = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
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

/** The permissions of a wallet that asks nothing of a page that may read its accounts already. */
const unasked = (
  wallet: Wallet,
  answer: (permissions: unknown) => unknown,
): MockProvider.Handler => ({
  method: "wallet_requestPermissions",
  respond: (params) =>
    Effect.map(
      wallet.accounts().length > 0
        ? wallet.standard("wallet_getPermissions", [])
        : wallet.standard("wallet_requestPermissions", params),
      answer,
    ),
});

/**
 * What each says of permissions (EIP-2255). MetaMask answers as the EIP writes it, and asks its
 * user each time a page wants them.
 */
const permissions = (
  wallet: Wallet,
): Readonly<Record<Profile["_tag"], ReadonlyArray<MockProvider.Handler>>> => {
  const named = (list: unknown) =>
    Array.isArray(list) && list.length > 0 ? [{ parentCapability: "eth_accounts" }] : [];
  let requested = false;
  return {
    MetaMask: [],
    // It lists what a page asked for by this method, and not what a connection gave (ProviderController.ts).
    Ambire: [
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
    ],
    // Only the name of the method (controller.ts).
    Rabby: [
      unasked(wallet, named),
      {
        method: "wallet_getPermissions",
        respond: (params) => Effect.map(wallet.standard("wallet_getPermissions", params), named),
      },
    ],
    // It gives the permission back, then answers an error (handleProviderRequest.ts).
    Rainbow: [
      ...["wallet_getPermissions", "wallet_requestPermissions"].map((method) => ({
        method,
        respond: () => refusal(-32004, "Method not supported"),
      })),
      {
        method: "wallet_revokePermissions",
        respond: (params) =>
          Effect.andThen(
            wallet.standard("wallet_revokePermissions", params),
            refusal(-32603, "next"),
          ),
      },
    ],
    // It has none, nor a list of tokens: its node is asked, and what that says has no code.
    Safe: [
      "wallet_getPermissions",
      "wallet_requestPermissions",
      "wallet_revokePermissions",
      "wallet_watchAsset",
    ].map((method) => ({
      method,
      respond: () => refusal(-32000, `unsupported operation (${method})`),
    })),
  };
};

/** The handlers of a profile, to put before those of the wallet it changes. */
export const of = (profile: Profile, wallet: Wallet): ReadonlyArray<MockProvider.Handler> => [
  ...permissions(wallet)[profile._tag],
  ...batching(profile, wallet),
];

const batching = (profile: Profile, wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  switch (profile._tag) {
    case "Ambire":
      // with `atomic: "none"`, a wallet with no EIP-5792 at all
      return wallet.atomic === "none" ? [] : ambire(wallet);
    case "MetaMask":
      return wallet.atomic === "none" ? [] : metamask(wallet, profile.eip7702 ?? []);
    case "Rainbow":
      return rainbow(wallet);
    case "Rabby":
      return rabby(wallet);
    case "Safe":
      return safe(wallet);
  }
};
