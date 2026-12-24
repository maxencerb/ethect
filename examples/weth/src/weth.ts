import { Effect, Stream } from "effect";
import {
  Abi,
  Address,
  Block,
  Call,
  Connection,
  Contract,
  Erc20,
  Signer,
  Transport,
  Tx,
} from "@ethect/core";
import { show } from "./amounts.ts";

const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");

/** Of ether, and of wrapped ether. */
export const DECIMALS = 18;

// An ERC-20 with two functions more.
const Weth = Contract.extend(
  Erc20,
  Abi.parse(["function deposit() payable", "function withdraw(uint256 amount)"]),
);

export interface Balances {
  readonly ether: bigint;
  readonly weth: bigint;
}

const balancesOf = (account: Address.Address) =>
  Call.all({ ether: Call.balance(account), weth: Weth(WETH).balanceOf(account) });

/** The balances of the connected account, at each block. `offline`: the node did not answer. */
export const balances = Connection.changes.pipe(
  Stream.map((state) => (state.status === "connected" ? state.accounts[0] : undefined)),
  Stream.changes, // a wallet that changes chain keeps its account
  Stream.switchMap((account) => (account === undefined ? Stream.empty : follow(account))),
);

const follow = (
  account: Address.Address,
): Stream.Stream<Balances | "offline", never, Transport.Transport | Call.Reader> =>
  Block.watch.pipe(
    // A page that slept finds every block it missed: the last one is enough.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(() => balancesOf(account)),
    Stream.catch(() =>
      Stream.concat(
        Stream.succeed("offline" as const),
        Stream.unwrap(
          Effect.as(
            Effect.sleep("2 seconds"),
            Stream.suspend(() => follow(account)),
          ),
        ),
      ),
    ),
  );

export const wrap = (amount: bigint) =>
  Effect.gen(function* () {
    const { ether } = yield* balancesOf(yield* Signer.address);
    if (amount > ether) return `You hold ${show(ether, DECIMALS)} ether only`;
    yield* Weth(WETH).deposit().pipe(Tx.value(amount), Tx.send);
    return `Wrapped ${show(amount, DECIMALS)} ether`;
  });

export const unwrap = (amount: bigint) =>
  Effect.gen(function* () {
    const { weth } = yield* balancesOf(yield* Signer.address);
    if (amount > weth) return `You hold ${show(weth, DECIMALS)} wrapped ether only`;
    yield* Weth(WETH).withdraw(amount).pipe(Tx.send);
    return `Unwrapped ${show(amount, DECIMALS)} ether`;
  });
