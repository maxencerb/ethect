import { Effect, Exit, Fiber, FiberMap, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Query } from "effect/ui";
import { Address, Connection, Eip1193 } from "@ethect/core";
import { Eth, Wallet } from "@ethect/core/rpc";
import { Capability, type State } from "./data.ts";
import { readOf } from "./look/account.ts";
import { heldOf } from "./reading.ts";
import { orUnavailable, Unavailable } from "./unavailable.ts";

/** Whether the wallet has each one, from what it says under its name. The panel has their order. */
const has: Record<Capability, (said: Readonly<Record<string, unknown>>) => boolean> = {
  // "ready": it asks to upgrade the account with the first batch
  atomic: ({ status }) => status === "supported" || status === "ready",
  paymasterService: ({ supported }) => supported === true,
  auxiliaryFunds: ({ supported }) => supported === true,
};
const names = Object.keys(has) as ReadonlyArray<Capability>;

const read = Effect.fnUntraced(function* (address: Address.Address, chainId: number) {
  const accounts = yield* Eth.accounts();
  if (!accounts.includes(address)) {
    return yield* new Unavailable({ message: "The wallet is locked, or gives another account" });
  }
  const byChain = yield* Wallet.getCapabilities(address, [chainId]);
  const said = { ...byChain[0], ...byChain[chainId] };
  return names.filter((name) => said[name] !== undefined && has[name](said[name]));
});

/**
 * Asks the wallet that is connected. A question ends with the connection that it was asked over: when the
 * same wallet is connected again before it answered, it is asked again.
 */
const ask = Effect.fnUntraced(function* (
  connection: Connection.Connection["Service"],
  { address, chainId, wallet }: Asked,
) {
  while (true) {
    const session = yield* connection.openSession;
    if (heldOf(yield* connection.get)?.wallet !== wallet) {
      return yield* new Unavailable({ message: "Another wallet is connected" });
    }
    const question = Effect.provide(read(address, chainId), Eip1193.bare(session.provider));
    const said = yield* Effect.exit(
      Effect.acquireUseRelease(Effect.forkIn(question, session.scope), Fiber.join, Fiber.interrupt),
    );
    if (!Exit.hasInterrupts(said)) return yield* said;
    if ((yield* connection.openSession).scope === session.scope) {
      return yield* new Unavailable({ message: "The connection of the app is gone" });
    }
  }
}, orUnavailable);

/**
 * What the connected wallet can do for an account on a network (EIP-5792), of what its person gets something
 * from. `wallet` is its `id`, as the state of the connection has it.
 *
 * ```text
 * asked          as a component begins to show it: wallet_getCapabilities(account, [chainId])
 * eth_accounts   is asked first, which no wallet shows to its person. One that is locked, or that they took
 *                the site away from, has no account there. The other question opens a window in some of them
 *                (Ambire), for the password or to connect
 * no answer yet  it is not asked again: some bring their window to the front each time. All that ask it
 *                meanwhile get that answer, and it is waited for with nobody to see it
 * chain 0        what is under it holds on every chain
 * ```
 */
export class GetCapabilities extends Query.Service<GetCapabilities>()(
  "@ethect/ui/GetCapabilities",
  {
    args: { wallet: Schema.String, address: Address.wireSchema, chainId: Schema.Number },
    success: Schema.Array(Capability),
    error: Unavailable,
    staleTime: 0,
    // a window of the wallet comes for who opens the panel, and never by itself
    refetchOnVisibility: false,
    refetchOnConnectivity: false,
    server: false,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const connection = yield* Connection.Connection;
      /** What waits in a wallet, for every cache of the page. It ends with the layer. */
      const questions = yield* FiberMap.make<string, ReadonlyArray<Capability>, Unavailable>();
      return Effect.fnUntraced(function* (asked: Asked) {
        const key = `${asked.wallet} ${asked.address} ${asked.chainId}`;
        const question = yield* Option.match(yield* FiberMap.get(questions, key), {
          onNone: () => FiberMap.run(questions, key, ask(connection, asked)),
          onSome: Effect.succeed,
        });
        return yield* Fiber.join(question);
      });
    }),
  );
}
type Asked = typeof GetCapabilities.args.Type;

/** What it is asked with, for the account that is shown, once its wallet is back. */
export const capabilitiesArgs = (state: State) => {
  const account = state.connection._tag === "Reconnecting" ? undefined : readOf(state);
  return (
    account && {
      wallet: account.wallet.id,
      address: account.address,
      chainId: account.chainId,
    }
  );
};

/** What is known that it can do: nothing for one that does not say it. */
export const canOf = (said: Query.Result<typeof GetCapabilities>): ReadonlyArray<Capability> =>
  AsyncResult.getOrElse(said, () => []);
