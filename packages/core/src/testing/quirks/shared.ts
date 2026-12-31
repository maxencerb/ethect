/** What the wallets of `quirks/` are written with, and what each of them says. */
import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as MockProvider from "../MockProvider.ts";
import type { Options, Profile } from "../TestWallet.ts";

export type Failure = MockProvider.Failure;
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

/** What a wallet does in its own way. */
export interface Quirks {
  /** What it answers, put before what a wallet that follows the EIPs answers. */
  readonly handlers: (wallet: Wallet, profile: Profile) => ReadonlyArray<MockProvider.Handler>;
  /** What it says of permissions (EIP-2255), where that is not what the EIP writes. */
  readonly permissions: (wallet: Wallet) => ReadonlyArray<MockProvider.Handler>;
  /**
   * How it refuses typed data for another chain than the one it is on. EIP-712 says to refuse it, and
   * with no code. A wallet that has none here does not look.
   */
  readonly mismatch?: {
    readonly code: number;
    readonly message: (asked: number, on: number) => string;
  };
  /** Whether it sends on the chain it is on, whatever chain a transaction names. */
  readonly isHeedless: boolean;
  /** The code a method that it does not have is refused with. */
  readonly missing: number;
  /**
   * What becomes of a request to connect while the window of another one is open. `first` ends as
   * that window does. `next` is a window of its own, once the other is closed.
   */
  readonly connectingTwice: (
    first: Effect.Effect<void, Failure>,
    next: Effect.Effect<void, Failure>,
  ) => Effect.Effect<void, Failure>;
  /**
   * What becomes of a request its user has not answered when the page moves the wallet to another
   * chain: it is refused with 4001, stays for the chain it was made on, or follows the wallet.
   * `stays` and `follows` were seen in the wallets, over nodes that count what they are sent.
   */
  readonly whenMoved: "refused" | "stays" | "follows";
  /** Whether a batch runs on the chain it names while the page is on another one. */
  readonly batchesElsewhere: boolean;
}

export const refusal = (
  code: number,
  message: string,
  data?: unknown,
): Effect.Effect<never, Failure> =>
  Effect.fail({ code, message, ...(data === undefined ? {} : { data }) });

/** Whether a request was refused with this code. */
export const refusedWith =
  (code: number) =>
  (error: unknown): boolean =>
    (error as Partial<Failure>).code === code;

export const hex = (n: number | bigint) => `0x${n.toString(16)}`;

/** The first param, as the app sent it. */
export const first = (params: unknown): unknown => (Array.isArray(params) ? params[0] : undefined);

/** The fields of a request that is one object, as the app sent them: a batch, a transaction. */
export const requestOf = (params: unknown): Readonly<Record<string, unknown>> => {
  const request = first(params);
  return typeof request === "object" && request !== null
    ? (request as Record<string, unknown>)
    : {};
};

/** The account a param names, read in any case, when the wallet holds it. */
export const held = (wallet: Wallet, address: unknown) =>
  typeof address === "string"
    ? wallet.accounts().find((account) => account === address.toLowerCase())
    : undefined;

/** The chain a request to switch to one names, when the wallet does not know it: as it was sent. */
export const unknownChain = (wallet: Wallet, params: unknown) =>
  Effect.gen(function* () {
    const { chainId } = (first(params) ?? {}) as { readonly chainId?: string };
    if (chainId === undefined) return undefined;
    return (yield* wallet.known).includes(Number(chainId)) ? undefined : chainId;
  });

/**
 * The chains the app gave the wallet, and the handler that keeps them: it knows no more of them
 * than their node, where it batches on the chains it came with.
 */
export const givenChains = (wallet: Wallet) => {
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
export const refusedUpgrade = <A>(sending: Effect.Effect<A, unknown>): Effect.Effect<A, unknown> =>
  Effect.catchIf(sending, refusedWith(5750), () => refusal(4001, "User rejected the request."));

/** Refuses each method of EIP-5792 with `code`. */
export const without = (code: number, message: (method: string) => string) =>
  ["wallet_getCapabilities", "wallet_sendCalls", "wallet_getCallsStatus"].map(
    (method): MockProvider.Handler => ({
      method,
      respond: () => refusal(code, message(method)),
    }),
  );

/** The permissions of a wallet that asks nothing of a page that may read its accounts already. */
export const unasked = (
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

/** A second request to connect is refused at once, while the window of the first is open. */
export const alreadyAsking = (): Effect.Effect<void, Failure> =>
  refusal(-32002, "The wallet is already asking its user to connect this page");

/** The methods that ask the user to sign or to send. */
export const signing = ["personal_sign", "eth_signTypedData_v4", "eth_sendTransaction"] as const;

/** The account a request to sign or to send is for, as the app wrote it. */
export const signerOf = (method: (typeof signing)[number], params: unknown): unknown => {
  if (!Array.isArray(params)) return undefined;
  if (method === "personal_sign") return params[1];
  return method === "eth_signTypedData_v4" ? params[0] : params[0]?.from;
};
