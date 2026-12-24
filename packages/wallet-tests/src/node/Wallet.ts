/** What the suite knows of a wallet that runs in Node: a provider, and a person who answers it. */
import { type Eip1193, Transport } from "@ethect/core";
import { TestWallet } from "@ethect/core/testing";
import { Effect, type Scope } from "effect";
import { accounts } from "../suite/chains.ts";
import type { Differences } from "../suite/expected.ts";

/** What a wallet is given. */
export interface Given {
  /** The nodes of the chains, by id. */
  readonly nodes: ReadonlyMap<number, Transport.Transport["Service"]>;
  /** The chains it knows from the start, the first being the one it is on. */
  readonly knows: readonly [number, ...ReadonlyArray<number>];
  /** Whether the person says yes to a prompt that comes now. */
  readonly approves: () => boolean;
}

export interface Made {
  readonly provider: Eip1193.Provider;
  /** The person picks an account, by its place in the setting. */
  readonly picks: (account: 0 | 1) => Effect.Effect<void>;
}

export interface NodeWallet {
  readonly name: string;
  readonly make: (given: Given) => Effect.Effect<Made, never, Scope.Scope>;
  /** What the extension it stands for does its own way. */
  readonly real: Differences;
  /** What it does not do as that extension, and why. */
  readonly differs: Differences;
}

type Params = Parameters<Transport.Transport["Service"]["request"]>[1];

/**
 * A wallet names the gas of what it sends. Left to anvil, a transaction that reverts gets the
 * whole block, and anvil 1.11 never mines that one on Base.
 */
const withGas = (params: Params): Params =>
  Array.isArray(params) ? [{ gas: "0xf4240", ...(params[0] as object) }] : params;

/** A `TestWallet` on several chains, each with a node of its own. */
export const testWallet = (
  { nodes, knows, approves }: Given,
  options: Pick<TestWallet.Options, "like" | "atomic">,
): Effect.Effect<Made, never, Scope.Scope> =>
  Effect.gen(function* () {
    // It is over one node: that of the chain it is on.
    let on: number = knows[0];
    const node: Transport.Transport["Service"] = {
      request: (method, params) =>
        nodes.get(on)!.request(method, method === "eth_sendTransaction" ? withGas(params) : params),
    };
    const wallet = yield* TestWallet.make({
      ...options,
      accounts,
      chains: knows,
      // a page its user has not connected yet
      permitted: false,
      approve: () => Effect.sync(approves),
    }).pipe(Effect.provideService(Transport.Transport, node));
    wallet.provider.on("chainChanged", (chainId: string) => {
      on = Number(chainId);
    });
    return {
      provider: wallet.provider,
      picks: (account) => wallet.setAccounts(account === 0 ? accounts : [accounts[1], accounts[0]]),
    };
  });
