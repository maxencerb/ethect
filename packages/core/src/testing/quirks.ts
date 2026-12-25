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
import { chainOf } from "../signer/wallet/typedData.ts";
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
  /**
   * Has `wallet_getCallsStatus` know a transaction of an account as a batch, whose id is its hash.
   */
  readonly follow: (hash: Hash.Hash, from: Address.Address) => Effect.Effect<void, Failure>;
  /** The batches it sent, by the hash of their transaction: those of before a reload are there. */
  readonly ops: Map<string, { readonly from: Address.Address; readonly chainId: number }>;
  /** What a wallet that answers as EIP-5792 writes it answers. */
  readonly standard: (method: string, params: unknown) => Effect.Effect<unknown, unknown>;
}

const refusal = (code: number, message: string, data?: unknown): Effect.Effect<never, Failure> =>
  Effect.fail({ code, message, ...(data === undefined ? {} : { data }) });

/** Whether a request was refused with this code. */
const refusedWith =
  (code: number) =>
  (error: unknown): boolean =>
    (error as Partial<Failure>).code === code;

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

/** What the status of a batch has, as EIP-5792 writes it, of what a wallet writes its own way. */
interface Status {
  readonly status: number;
  readonly receipts: ReadonlyArray<{ readonly gasUsed: string; readonly blockNumber: string }>;
}

/** The account a param names, read in any case, when the wallet holds it. */
const held = (wallet: Wallet, address: unknown) =>
  typeof address === "string"
    ? wallet.accounts().find((account) => account === address.toLowerCase())
    : undefined;

/** The chain a request to switch to one names, when the wallet does not know it: as it was sent. */
const unknownChain = (wallet: Wallet, params: unknown) =>
  Effect.gen(function* () {
    const { chainId } = (first(params) ?? {}) as { readonly chainId?: string };
    if (chainId === undefined) return undefined;
    return (yield* wallet.known).includes(Number(chainId)) ? undefined : chainId;
  });

/**
 * The chains the app gave the wallet, and the handler that keeps them: it knows no more of them
 * than their node, where it batches on the chains it came with.
 */
const givenChains = (wallet: Wallet) => {
  const given = new Set<number>();
  const add: MockProvider.Handler = {
    method: "wallet_addEthereumChain",
    respond: (params) =>
      Effect.gen(function* () {
        const chainId = yield* unknownChain(wallet, params);
        const answer = yield* wallet.standard("wallet_addEthereumChain", params);
        if (chainId !== undefined) given.add(Number(chainId));
        return answer;
      }),
  };
  return { given, add };
};

/** A user who refuses the upgrade of their account refuses the request: 4001, and not 5750. */
const refusedUpgrade = <A>(sending: Effect.Effect<A, unknown>): Effect.Effect<A, unknown> =>
  Effect.catchIf(sending, refusedWith(5750), () => refusal(4001, "User rejected the request."));

/** Refuses each method of EIP-5792 with `code`. */
export const without = (code: number, message: (method: string) => string) =>
  ["wallet_getCapabilities", "wallet_sendCalls", "wallet_getCallsStatus"].map(
    (method): MockProvider.Handler => ({
      method,
      respond: () => refusal(code, message(method)),
    }),
  );

/**
 * Ambire (ProviderController.ts): capabilities of the account keyed by its
 * checksummed address, for every chain; a batch on the chain it names, whose id
 * is that of the transaction it sent; a status looked up under the chain and the
 * account the app is on now.
 */
const ambire = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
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

/** The methods that ask the user to sign or to send. */
const signing = ["personal_sign", "eth_signTypedData_v4", "eth_sendTransaction"] as const;

/** The account a request to sign or to send is for, as the app wrote it. */
const signerOf = (method: (typeof signing)[number], params: unknown): unknown => {
  if (!Array.isArray(params)) return undefined;
  if (method === "personal_sign") return params[1];
  return method === "eth_signTypedData_v4" ? params[0] : params[0]?.from;
};

/**
 * MetaMask (eip-5792-middleware, transaction-controller): it batches only on
 * the chains of its signed EIP-7702 list. Anywhere else, several calls fail
 * with 5710 and the chain is left out of its capabilities. A chain the app gave
 * it holds none of its accounts, until the app asks for them again.
 */
const metamask = (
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

/**
 * Rainbow (provider 0.2.0, browser extension): EIP-5792 behind a remote flag,
 * every field of `wallet_sendCalls` required, and batches only through a
 * delegation. An account it cannot delegate gets -32004, its "method not
 * supported", where EIP-5792 says `unsupported`. A chain it does not know is
 * an invalid request, and one the user refuses to add is -32003. It batches on
 * no chain the app gave it.
 */
const rainbow = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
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

/**
 * Rabby (rpcFlow.ts, controller.ts): a method with no handler is not found, and EIP-5792 has
 * none. Its 4902 reaches the app inside an internal error. It signs and sends for the account
 * it is on, and another one is an invalid param. A token its user took is answered with nothing.
 */
const rabby = (wallet: Wallet): ReadonlyArray<MockProvider.Handler> => [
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
    // It lists what a page asked for by this method, and not what a connection gave
    // (ProviderController.ts).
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

/** What Rabby answers when what it is asked to sign names another chain than the one it is on. */
export const ELSEWHERE = "chainId should be same as current chainId";

/** Those that do not read the chain of a transaction: they send it on the chain they are on. */
const heedless: ReadonlySet<Profile["_tag"]> = new Set(["Ambire", "MetaMask", "Rainbow"]);

/** A transaction without the chain it names. */
const withoutChain = (params: unknown) => {
  const { chainId: _, ...transaction } = sendCallsOf(params);
  return [transaction];
};

/**
 * How each refuses typed data for another chain than the one it is on. EIP-712 says to refuse it,
 * and with no code. Safe{Wallet} does not look: it hands the data to its owners.
 */
const mismatches: Readonly<
  Record<
    Exclude<Profile["_tag"], "Safe">,
    readonly [code: number, message: (asked: number, on: number) => string]
  >
> = {
  Ambire: [
    -32600,
    (asked, on) =>
      `The domain chainId (${asked}) does not match the current network chainId (${on})`,
  ],
  MetaMask: [
    -32603,
    (asked, on) => `Provided chainId "${asked}" must match the active chainId "${on}"`,
  ],
  Rainbow: [-32600, () => "Chain Id mismatch"],
  Rabby: [-32602, () => ELSEWHERE],
};

/** The chain of the typed data in a request, when it can be read. */
const typedFor = (params: unknown): number | undefined => {
  try {
    return chainOf(JSON.parse((params as ReadonlyArray<string>)[1]!));
  } catch {
    return undefined;
  }
};

const handlers = (
  tag: Exclude<Profile["_tag"], "Safe">,
  profile: Profile,
  wallet: Wallet,
): ReadonlyArray<MockProvider.Handler> => {
  switch (tag) {
    case "Ambire":
      // with `atomic: "none"`, a wallet with no EIP-5792 at all
      return wallet.atomic === "none" ? [] : ambire(wallet);
    case "MetaMask":
      return metamask(wallet, profile.eip7702 ?? []);
    case "Rainbow":
      return rainbow(wallet);
    case "Rabby":
      return rabby(wallet);
  }
};

/** The handlers of a profile, to put before those of the wallet it changes. */
export const of = (profile: Profile, wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  const allowed = permissions(wallet)[profile._tag];
  if (profile._tag === "Safe") return [...allowed, ...safe(wallet)];
  const [code, message] = mismatches[profile._tag];
  const typedData = "eth_signTypedData_v4";
  const sign = (params: unknown) =>
    Effect.gen(function* () {
      const [asked, on] = [typedFor(params), yield* wallet.chain];
      return yield* asked === undefined || asked === on
        ? wallet.standard(typedData, params)
        : refusal(code, message(asked, on));
    });
  const transaction = "eth_sendTransaction";
  const send = (params: unknown) =>
    wallet.standard(transaction, heedless.has(profile._tag) ? withoutChain(params) : params);
  const standard: Wallet["standard"] = (method, params) =>
    method === typedData
      ? sign(params)
      : method === transaction
        ? send(params)
        : wallet.standard(method, params);
  return [
    ...allowed,
    ...handlers(profile._tag, profile, { ...wallet, standard }),
    { method: typedData, respond: sign },
    { method: transaction, respond: send },
  ];
};

/** The codes that are not -32601. Safe{Wallet} asks its node, and gives what that says no code. */
const missingIn: Partial<Record<Profile["_tag"], number>> = { Rainbow: -32004, Safe: -32000 };

/**
 * What becomes of a request to connect while the window of another one is open. `first` ends as
 * that window does. `next` is a window of its own, once the other is closed.
 *
 * | Wallet             | The second request                                       |
 * | ------------------ | -------------------------------------------------------- |
 * | MetaMask, and none | is refused at once: -32002                               |
 * | Rabby              | is refused at once: -32001, and its words                |
 * | Ambire             | gets the answer of the first: there is one window        |
 * | Rainbow            | waits, then its user is asked again                      |
 */
export const connectingTwice = (
  profile: Profile | undefined,
  first: Effect.Effect<void, Failure>,
  next: Effect.Effect<void, Failure>,
): Effect.Effect<void, Failure> => {
  switch (profile?._tag) {
    case "Ambire":
      return first;
    case "Rainbow":
      return next;
    case "Rabby":
      return refusal(-32001, "Already processing connect. Please wait.");
    default:
      return refusal(-32002, "The wallet is already asking its user to connect this page");
  }
};

/** Whether a batch runs on the chain it names while the page is on another one. */
export const batchesElsewhere = (profile: Profile | undefined): boolean =>
  profile?._tag === "Ambire";

/**
 * What becomes of a request its user has not answered when the page moves the wallet to another
 * chain.
 *
 * | Wallet             | The open request                                       |
 * | ------------------ | ------------------------------------------------------ |
 * | Rabby, Ambire      | stays, and is sent on the chain it was made on         |
 * | Rainbow            | stays, and is sent on the chain the wallet is on then  |
 * | any other          | is refused with 4001                                   |
 *
 * The first two were seen in the wallets, over nodes that count what they are sent. MetaMask 13.61.1
 * was seen to do another thing, which is not played here: it does not answer the switch while a
 * request is open, and sends that one on the chain it was made on.
 */
export const whenMoved = (profile: Profile | undefined): "refused" | "stays" | "follows" => {
  switch (profile?._tag) {
    case "Rainbow":
      return "follows";
    case "Rabby":
    case "Ambire":
      return "stays";
    default:
      return "refused";
  }
};

/** The code a method the wallet does not have is refused with. */
export const missing = (profile: Profile | undefined): number =>
  // 4200 is that of EIP-1193, which none of them gives
  profile === undefined ? 4200 : (missingIn[profile._tag] ?? -32601);
