import { Effect, Schedule, Stream } from "effect";
import {
  Abi,
  Address,
  Amount,
  Block,
  Call,
  Connection,
  Contract,
  Erc20,
  Signer,
  Transport,
  Tx,
} from "@ethect/core";

const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");

/** Of ether, and of wrapped ether. */
export const DECIMALS = 18;

// An ERC-20 with two functions more.
const Weth = Contract.extend(
  Erc20,
  Abi.parse(["function deposit() payable", "function withdraw(uint256 amount)"]),
);

const balancesOf = (account: Address.Address) =>
  Call.all({ ether: Call.balance(account), weth: Weth(WETH).balanceOf(account) });

/** What the page shows of the connected account. */
export interface Holdings {
  readonly account?: Address.Address;
  /** Absent until the node answered. */
  readonly held?: { readonly ether: bigint; readonly weth: bigint };
  readonly isOffline: boolean;
}

/** The connected account and its balances, at each block. */
export const holdings = Connection.changes.pipe(
  Stream.map((state) => {
    // While another wallet is asked, the account stays.
    const shown = state._tag === "Connecting" ? state.replaces : state;
    // At a visit, the account of the last one is there before its wallet answers.
    return shown === undefined || shown._tag === "Disconnected" ? undefined : shown.accounts[0];
  }),
  Stream.changes, // a wallet that changes chain keeps its account
  Stream.switchMap((account): ReturnType<typeof follow> => {
    if (account === undefined) return Stream.succeed({ isOffline: false });
    return Stream.concat(Stream.succeed({ account, isOffline: false }), follow(account));
  }),
);

const follow = (
  account: Address.Address,
): Stream.Stream<Holdings, never, Transport.Transport | Call.Reader> =>
  Block.watch.pipe(
    // A page that slept finds every block it missed: the last one is enough.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(() => balancesOf(account)),
    Stream.map((held) => ({ account, held, isOffline: false })),
    Stream.catch(() =>
      Stream.concat(
        Stream.succeed({ account, isOffline: true }),
        Stream.unwrap(
          Effect.as(
            Effect.sleep("2 seconds"),
            Stream.suspend(() => follow(account)),
          ),
        ),
      ),
    ),
  );

/** Signs a call, says each step, and waits for the block. The node may be away for a while. */
const send = <A, E>(call: Call.Call<A, E>, say: (text: string) => void) =>
  Effect.gen(function* () {
    const pending = yield* Tx.submit(call);
    say("Sent. Waiting for its block…");
    yield* Tx.wait(pending).pipe(
      Effect.retry({
        while: (error) => !Tx.isOutcome(error) && error._tag !== "TxLost",
        schedule: Schedule.spaced("3 seconds"),
      }),
    );
  });

export const wrap = (amount: bigint, say: (text: string) => void) =>
  Effect.gen(function* () {
    const { ether } = yield* balancesOf(yield* Signer.address);
    if (amount > ether) return `You hold ${Amount.format(ether, DECIMALS)} ether only`;
    yield* send(Weth(WETH).deposit().pipe(Tx.value(amount)), say);
    return `Wrapped ${Amount.format(amount, DECIMALS)} ether`;
  });

export const unwrap = (amount: bigint, say: (text: string) => void) =>
  Effect.gen(function* () {
    const { weth } = yield* balancesOf(yield* Signer.address);
    if (amount > weth) return `You hold ${Amount.format(weth, DECIMALS)} wrapped ether only`;
    yield* send(Weth(WETH).withdraw(amount), say);
    return `Unwrapped ${Amount.format(amount, DECIMALS)} ether`;
  });
