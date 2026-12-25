import { Effect } from "effect";
import { Abi, Address, Hex, Tx } from "@ethect/core";
import { Router, ROUTER, type Token } from "./contracts.ts";
import type { Quote } from "./quote.ts";

/** What the user asks for: a quote, and the least they accept. */
export interface Order {
  readonly from: Token;
  readonly to: Token;
  readonly quote: Quote;
  readonly least: bigint;
}

/** The least a swap may give: the quote less the slippage, in hundredths of a percent. */
export const leastOf = (amountOut: bigint, slippage: number) =>
  (amountOut * BigInt(10_000 - slippage)) / 10_000n;

/** Two addresses the router reads as "whoever called" and "the router". */
const TO_SENDER = Address.makeUnsafe("0x0000000000000000000000000000000000000001");
const TO_ROUTER = Address.makeUnsafe("0x0000000000000000000000000000000000000002");

// What the router is told to do, one byte each: https://docs.uniswap.org/contracts/universal-router
const [SWAP, WRAP, UNWRAP] = ["0x00", "0x0b", "0x0c"] as const;

/** The call that swaps. The router wraps the ether it is paid, and unwraps the ether it gives. */
export const swapCall = ({ from, to, quote, least }: Order, deadline: bigint) =>
  Effect.gen(function* () {
    const amount = [Abi.address, Abi.uint256] as const;
    const swap = yield* Abi.encode(
      [Abi.address, Abi.uint256, Abi.uint256, Abi.bytes, Abi.bool],
      [to.native ? TO_ROUTER : TO_SENDER, quote.amountIn, least, quote.path, !from.native],
    );
    const router = Router(ROUTER);
    if (from.native) {
      const wrap = yield* Abi.encode(amount, [TO_ROUTER, quote.amountIn]);
      return router
        .execute(Hex.concat([WRAP, SWAP]), [wrap, swap], deadline)
        .pipe(Tx.value(quote.amountIn));
    }
    if (!to.native) return router.execute(SWAP, [swap], deadline);
    const unwrap = yield* Abi.encode(amount, [TO_SENDER, least]);
    return router.execute(Hex.concat([SWAP, UNWRAP]), [swap, unwrap], deadline);
  });
