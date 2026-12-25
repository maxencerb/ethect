// What a page that wraps ether needs, and what it does: the three files beside this one show it.
import { Effect, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  Abi,
  Address,
  Block,
  Call,
  Connection,
  Contract,
  Fn,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { TOKENS, URL } from "../../constants.ts";

const Weth = Contract.make({
  deposit: Fn.payable()("deposit", { inputs: [] }),
  balanceOf: Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
});
const weth = Weth(Address.makeUnsafe(TOKENS[3]));

const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer({ initial: Connection.fromCookie(document.cookie) })),
  Layer.provideMerge(Wallets.browser),
  Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(URL)))),
  Layer.provide(FetchHttpClient.layer),
);
const runtime = ManagedRuntime.make(App);

export interface State {
  readonly wallets: ReadonlyArray<Wallets.Wallet>;
  readonly connection: Connection.State;
  readonly balance: bigint | undefined;
}
export const initial: State = {
  wallets: [],
  connection: { status: "disconnected" },
  balance: undefined,
};

/** Follows the wallets, the connection and the balance, until `stop`. */
export const follow = (set: (part: Partial<State>) => void) => {
  const show = <K extends keyof State, E, R>(key: K, values: Stream.Stream<State[K], E, R>) =>
    Stream.runForEach(values, (value) => Effect.sync(() => set({ [key]: value })));
  const balances = Block.watch.pipe(
    Stream.mapEffect(() =>
      Effect.gen(function* () {
        const [ether, wrapped] = yield* Call.all([
          Call.balance(yield* Signer.address),
          weth.balanceOf(yield* Signer.address),
        ]);
        return ether + wrapped;
      }),
    ),
  );
  const stop = runtime.runCallback(
    Effect.all(
      [
        show("wallets", Wallets.changes),
        show("connection", Connection.changes),
        Effect.ignore(show("balance", balances)),
      ],
      { concurrency: "unbounded" },
    ),
  );
  return () => stop();
};

export const connect = (wallet: Wallets.Wallet) =>
  void runtime.runPromise(Effect.ignore(Connection.connect(wallet)));

export const wrap = (wei: bigint) =>
  runtime.runPromise(
    weth.deposit().pipe(
      Tx.value(wei),
      Tx.send,
      Effect.map((receipt) => `Wrapped in block ${receipt.blockNumber}`),
      Effect.catchTag("SignerRejected", () => Effect.succeed("You refused in the wallet")),
      Effect.catch((error) => Effect.succeed(error.message)),
    ),
  );
