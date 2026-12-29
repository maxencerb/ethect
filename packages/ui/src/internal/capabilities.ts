/**
 * What the wallet that is connected can do (EIP-5792), of what its person gets something from.
 *
 * ```text
 * followed      the last answer, then the one of now: wallet_getCapabilities(account, [chainId])
 * eth_accounts  is asked first, which no wallet shows to its person. One that is locked, or that they
 *               took the site away from, has no account there. The other question opens a window in
 *               some of them (Ambire), for the password or to connect
 * no answer yet it is not asked again: some bring their window to the front each time. Its answer is
 *               kept, whether somebody still looks or not
 * chain 0       what is under it holds on every chain
 * a failure     nothing is said. Many wallets do not have the method
 * ```
 */
import { Effect, Fiber, Stream } from "effect";
import { type Address, type Connection, Eip1193 } from "@ethect/core";
import { Eth, Wallet } from "@ethect/core/rpc";
import type { Capabilities, Capability } from "./data.ts";

/** Whether the wallet has each one, from what it says under its name. The panel has their order. */
const has: Record<Capability, (said: Readonly<Record<string, unknown>>) => boolean> = {
  // "ready": it asks to upgrade the account with the first batch
  atomic: ({ status }) => status === "supported" || status === "ready",
  paymasterService: ({ supported }) => supported === true,
  auxiliaryFunds: ({ supported }) => supported === true,
};
const names = Object.keys(has) as ReadonlyArray<Capability>;

const read = Effect.fnUntraced(function* (address: Address.Address, chainId: number) {
  yield* Effect.filterOrFail(Eth.accounts(), (accounts) => accounts.includes(address));
  const byChain = yield* Wallet.getCapabilities(address, [chainId]);
  const said = { ...byChain[0], ...byChain[chainId] };
  const can = names.filter((name) => said[name] !== undefined && has[name](said[name]));
  return { address, chainId, can };
});

/** What a wallet was asked, of an account on a network. */
interface Asked {
  /** What it said the last time. */
  last?: Capabilities;
  /** The last question. It may wait for its answer. */
  question?: Fiber.Fiber<Capabilities, unknown>;
}

export const make = Effect.fnUntraced(function* ({
  connection,
}: {
  readonly connection: Connection.Connection["Service"];
}) {
  const scope = yield* Effect.scope;
  /** Of each wallet, for as long as it is connected. */
  const wallets = new WeakMap<Connection.Session, Map<string, Asked>>();
  return (address: Address.Address, chainId: number): Stream.Stream<Capabilities> =>
    Effect.gen(function* () {
      const session = yield* connection.openSession;
      const all = wallets.get(session) ?? new Map<string, Asked>();
      wallets.set(session, all);
      const key = `${address}@${chainId}`;
      const asked = all.get(key) ?? {};
      all.set(key, asked);
      const { last, question } = asked;
      const waits = question !== undefined && question.pollUnsafe() === undefined;
      const now = waits
        ? question
        : yield* read(address, chainId).pipe(
            Effect.provide(Eip1193.bare(session.provider)),
            Effect.tap((said) => Effect.sync(() => (asked.last = said))),
            Effect.forkIn(scope),
          );
      asked.question = now;
      return Stream.concat(
        last === undefined ? Stream.empty : Stream.succeed(last),
        Stream.fromEffect(Fiber.join(now)),
      );
    }).pipe(
      Stream.unwrap,
      Stream.catch(() => Stream.empty),
    );
});
