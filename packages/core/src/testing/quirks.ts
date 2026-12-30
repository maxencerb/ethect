/**
 * What each profile of `TestWallet` answers in its own way, as read in the files `profiles.ts` cites. A
 * file of `quirks/` has all that one wallet does: handlers put before those of a wallet that answers as
 * the EIPs write it, which answers everything else, and how it differs where no handler can say it.
 *
 * Params come as the app sent them, and answers go as the wallet sends them: nothing there is written
 * through ethect's schemas.
 */
import { Effect } from "effect";
import { chainOf } from "../signer/wallet/typedData.ts";
import type * as MockProvider from "./MockProvider.ts";
import { ambire } from "./quirks/ambire.ts";
import { metamask } from "./quirks/metamask.ts";
import { rabby } from "./quirks/rabby.ts";
import { rainbow } from "./quirks/rainbow.ts";
import { safe } from "./quirks/safe.ts";
import { alreadyAsking, type Quirks, refusal, sendCallsOf, type Wallet } from "./quirks/shared.ts";
import type { Profile } from "./TestWallet.ts";

export { ELSEWHERE } from "./quirks/rabby.ts";
export { without } from "./quirks/shared.ts";

const all: Readonly<Record<Profile["_tag"], Quirks>> = {
  Ambire: ambire,
  MetaMask: metamask,
  Rabby: rabby,
  Rainbow: rainbow,
  Safe: safe,
};

/** A wallet that is none of them: it answers as the EIPs write it. */
const none: Pick<Quirks, "missing" | "connectingTwice" | "whenMoved" | "batchesElsewhere"> = {
  // the code of EIP-1193, which none of them gives
  missing: 4200,
  connectingTwice: alreadyAsking,
  whenMoved: "refused",
  batchesElsewhere: false,
};

/** How a wallet differs where no handler says it. */
export const waysOf = (profile: Profile | undefined) =>
  profile === undefined ? none : all[profile._tag];

/** A transaction without the chain it names. */
const withoutChain = (params: unknown) => {
  const { chainId: _, ...transaction } = sendCallsOf(params);
  return [transaction];
};

/** The chain of the typed data in a request, when it can be read. */
const typedFor = (params: unknown): number | undefined => {
  try {
    return chainOf(JSON.parse((params as ReadonlyArray<string>)[1]!));
  } catch {
    return undefined;
  }
};

/** The handlers of a profile, to put before those of the wallet it changes. */
export const of = (profile: Profile, wallet: Wallet): ReadonlyArray<MockProvider.Handler> => {
  const { handlers, permissions, mismatch, isHeedless } = all[profile._tag];
  if (mismatch === undefined) return [...permissions(wallet), ...handlers(wallet, profile)];
  const typedData = "eth_signTypedData_v4";
  const sign = (params: unknown) =>
    Effect.gen(function* () {
      const [asked, on] = [typedFor(params), yield* wallet.chain];
      return yield* asked === undefined || asked === on
        ? wallet.standard(typedData, params)
        : refusal(mismatch.code, mismatch.message(asked, on));
    });
  const transaction = "eth_sendTransaction";
  const send = (params: unknown) =>
    wallet.standard(transaction, isHeedless ? withoutChain(params) : params);
  const standard: Wallet["standard"] = (method, params) =>
    method === typedData
      ? sign(params)
      : method === transaction
        ? send(params)
        : wallet.standard(method, params);
  return [
    ...permissions(wallet),
    ...handlers({ ...wallet, standard }, profile),
    { method: typedData, respond: sign },
    { method: transaction, respond: send },
  ];
};
