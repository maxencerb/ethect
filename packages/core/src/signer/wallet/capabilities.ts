/**
 * What the wallet can do for an account on a chain (EIP-5792).
 *
 * ```text
 * wallet_getCapabilities(account, [chainId])   once per account and chain
 *   what is under chain 0x0 holds on every chain: it is merged in
 *   the method is missing → a wallet with no capability
 * accountsChanged, chainChanged                everything kept is forgotten
 * ```
 */
import { Effect, type Scope } from "effect";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as WalletCapabilities from "../../rpc/shapes/wallet/WalletCapabilities.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import type { SignerError } from "../errors.ts";
import type { Capabilities, Signer } from "../service.ts";
import { failure } from "./failures.ts";
import { type Link, listen } from "./link.ts";

const statuses: ReadonlyArray<unknown> = ["supported", "ready"];

/** What a wallet says of several calls as one. Anything it does not say clearly is a no. */
const atomicOf = (all: WalletCapabilities.WalletCapabilities): Capabilities["atomic"] => {
  const status = all["atomic"]?.["status"];
  return statuses.includes(status) ? (status as Capabilities["atomic"]) : "unsupported";
};

export const make = (
  provider: Eip1193.Provider,
  wallet: Link,
): Effect.Effect<Signer["Service"]["capabilities"], never, Scope.Scope> =>
  Effect.gen(function* () {
    /** The answers kept, by account and chain. */
    let kept = new Map<string, Capabilities>();
    // A new map, not an emptied one: an answer on its way then lands in a map nobody reads.
    const forget = () => {
      kept = new Map();
    };
    const listening = yield* listen(provider, { accountsChanged: forget, chainChanged: forget });

    const ask = (
      account: Address.Address,
      chainId: number,
    ): Effect.Effect<Capabilities, SignerError> =>
      wallet(Wallet.getCapabilities(account, [chainId])).pipe(
        Effect.map((byChain) => ({ ...byChain[0], ...byChain[chainId] })),
        // a wallet without EIP-5792 has no capability
        Effect.catchIf(unserved, () => Effect.succeed({})),
        Effect.map((all) => ({ atomic: atomicOf(all), unattended: false, all })),
        Effect.mapError(failure(`say what it can do on chain ${chainId}`)),
      );

    return (account, chainId) =>
      Effect.suspend(() => {
        const key = `${account}:${chainId}`;
        const known = kept.get(key);
        if (known !== undefined) return Effect.succeed(known);
        const answers = kept;
        return Effect.tap(ask(account, chainId), (answer) =>
          Effect.sync(() => {
            if (listening) answers.set(key, answer);
          }),
        );
      });
  });
