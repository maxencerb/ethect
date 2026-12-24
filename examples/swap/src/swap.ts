import { Effect } from "effect";
import { type Address, Amount, Call, Erc20, Ev } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";
import { Permit2, PERMIT2, ROUTER, WETH } from "./contracts.ts";
import { sign, type Tell } from "./pending.ts";
import { type Order, swapCall } from "./router.ts";

/** How long a swap may wait for its block, in seconds, from the click. */
const TWENTY_MINUTES = 1200n;

/** The calls that let the router take the token until the deadline, less those already made. */
const allow = ({ from, quote }: Order, me: Address.Address, deadline: bigint) =>
  Effect.gen(function* () {
    const token = Erc20(from.address);
    const permit2 = Permit2(PERMIT2);
    const { held, permitted } = yield* Call.all({
      held: token.allowance(me, PERMIT2),
      permitted: permit2.allowance(me, from.address, ROUTER),
    });
    const approving = {
      doing: `Approving ${from.symbol}`,
      done: `${from.symbol} is approved. The swap is left to sign`,
    };
    const approve = { call: token.approve(PERMIT2, Amount.maxUint256), ...approving };
    // A token like USDT refuses to change an allowance that is not zero.
    const reset = { call: token.approve(PERMIT2, 0n), ...approving };
    const isPermitted =
      permitted.amount >= quote.amountIn && BigInt(permitted.expiration) >= deadline;
    const permit = {
      call: permit2.approve(from.address, ROUTER, quote.amountIn, Number(deadline)),
      doing: `Allowing the swap of ${from.symbol}`,
      done: `The swap of ${from.symbol} is allowed, and left to sign`,
    };
    return [
      ...(held >= quote.amountIn ? [] : held === 0n ? [approve] : [reset, approve]),
      ...(isPermitted ? [] : [permit]),
    ];
  });

/** What the account got, read from the transfers of the transaction. */
const received = ({ to }: Order, me: Address.Address, receipts: ReadonlyArray<Receipt.Receipt>) => {
  // Ether leaves no log: it is the WETH the router was given, and unwrapped.
  const [token, holder] = to.native ? [WETH, ROUTER] : [to.address, me];
  return Ev.decode(
    Erc20.Transfer,
    receipts.flatMap(({ logs }) => logs),
  )
    .filter((transfer) => transfer.log.address === token && transfer.to === holder)
    .reduce((total, transfer) => total + transfer.value, 0n);
};

/** Swaps, and gives what the account received. */
export const swap = (order: Order, me: Address.Address, tell: Tell) =>
  Effect.gen(function* () {
    const { from, to, quote } = order;
    // The clock is the one of the chain.
    const deadline = (yield* Call.timestamp) + TWENTY_MINUTES;
    const pair = `${Amount.format(quote.amountIn, from.decimals)} ${from.symbol} for ${to.symbol}`;
    const swapping = {
      call: yield* swapCall(order, deadline),
      doing: `Swapping ${pair}`,
      done: `Swapped ${pair}`,
    };
    const allowing = from.native ? [] : yield* allow(order, me, deadline);
    const receipts = yield* sign([...allowing, swapping], me, tell);
    return received(order, me, receipts);
  });
