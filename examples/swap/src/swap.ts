import { Data, Effect } from "effect";
import { Abi, Address, Call, Erc20, Ev, Hex, Signer, Transport, Tx } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";
import { show } from "./amounts.ts";
import { AnyToken, Permit2, PERMIT2, Router, ROUTER, type Token, Weth, WETH } from "./contracts.ts";
import { settle, type Tell } from "./pending.ts";
import { isWrap, type Quote } from "./quote.ts";

/** What the user asks for: a quote, the least they accept, and until when. */
export interface Order {
  readonly from: Token;
  readonly to: Token;
  readonly quote: Quote;
  readonly least: bigint;
  readonly seconds: number;
}

/** The least a swap may give: the quote less the slippage, in hundredths of a percent. */
export const leastOf = (amountOut: bigint, slippage: number) =>
  (amountOut * BigInt(10_000 - slippage)) / 10_000n;

const MAX_UINT256 = 2n ** 256n - 1n;
/** How long the router may take the token once Permit2 was told. */
const THIRTY_DAYS = 30 * 24 * 60 * 60;

/** Two addresses the router reads as "whoever called" and "the router". */
const TO_SENDER = Address.makeUnsafe("0x0000000000000000000000000000000000000001");
const TO_ROUTER = Address.makeUnsafe("0x0000000000000000000000000000000000000002");

const SWAP = "0x00";
const PERMIT = "0x0a";
const WRAP = "0x0b";
const UNWRAP = "0x0c";

/** What the user signs for Permit2: the router may take this much of this token. */
const PermitSingle = Abi.struct({
  details: Abi.struct({
    token: Abi.address,
    amount: Abi.uint160,
    expiration: Abi.uint48,
    nonce: Abi.uint48,
  }),
  spender: Abi.address,
  sigDeadline: Abi.uint256,
});

const permitTypes = {
  PermitSingle: [
    { name: "details", type: "PermitDetails" },
    { name: "spender", type: "address" },
    { name: "sigDeadline", type: "uint256" },
  ],
  PermitDetails: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint160" },
    { name: "expiration", type: "uint48" },
    { name: "nonce", type: "uint48" },
  ],
};

/** Asks for the signature, and gives the router's command that hands it to Permit2. */
const signPermit = ({ from, quote }: Order, nonce: number, now: bigint) =>
  Effect.gen(function* () {
    const message = {
      details: {
        token: from.address,
        amount: quote.amountIn,
        expiration: Number(now) + THIRTY_DAYS,
        nonce,
      },
      spender: ROUTER,
      sigDeadline: now + 1800n,
    };
    const signature = yield* Signer.signTypedData({
      domain: {
        name: "Permit2",
        chainId: yield* Transport.chainId,
        verifyingContract: PERMIT2,
      },
      types: permitTypes,
      primaryType: "PermitSingle",
      message,
    });
    return yield* Abi.encode([PermitSingle, Abi.bytes], [message, signature]);
  });

/** The call that swaps, with the permit in front when one was signed. */
const swapCall = (order: Order, deadline: bigint, permit?: Hex.Hex) =>
  Effect.gen(function* () {
    const { from, to, quote, least } = order;
    if (isWrap(from, to)) {
      const weth = Weth(WETH);
      return from.native
        ? weth.deposit().pipe(Tx.value(quote.amountIn))
        : weth.withdraw(quote.amountIn);
    }
    const commands: Array<readonly [command: Hex.Hex, input: Hex.Hex]> = [];
    if (permit) commands.push([PERMIT, permit]);
    if (from.native) {
      commands.push([
        WRAP,
        yield* Abi.encode([Abi.address, Abi.uint256], [TO_ROUTER, quote.amountIn]),
      ]);
    }
    commands.push([
      SWAP,
      yield* Abi.encode(
        [Abi.address, Abi.uint256, Abi.uint256, Abi.bytes, Abi.bool],
        [to.native ? TO_ROUTER : TO_SENDER, quote.amountIn, least, quote.path, !from.native],
      ),
    ]);
    if (to.native) {
      commands.push([UNWRAP, yield* Abi.encode([Abi.address, Abi.uint256], [TO_SENDER, least])]);
    }
    const call = Router(ROUTER).execute(
      Hex.concat(...commands.map(([command]) => command)),
      commands.map(([, input]) => input),
      deadline,
    );
    return from.native ? call.pipe(Tx.value(quote.amountIn)) : call;
  });

/** The swap was mined after its deadline: the router refused it, and nothing was swapped. */
export class SwapTooLate extends Data.TaggedError("SwapTooLate")<{ readonly deadline: bigint }> {}

// Until a revert is read on the block it was mined in: the time of that block says it was too late.
const explain = <E>(error: Tx.Reverted<E>, deadline: bigint | undefined) =>
  Effect.gen(function* () {
    const block = error.receipts.at(-1)?.blockNumber;
    if (deadline === undefined || block === undefined) return yield* error;
    const mined = yield* Call.timestamp.pipe(Call.block(block));
    return yield* mined > deadline ? new SwapTooLate({ deadline }) : error;
  });

/** One signature, then its block. The swap itself has a deadline. */
const sign = <const C extends ReadonlyArray<Call.Call<unknown, unknown>>>(
  calls: C,
  options: { from: Address.Address; doing: string; done: string; deadline?: bigint },
  tell: Tell,
) =>
  Effect.gen(function* () {
    const { from, doing, done, deadline } = options;
    tell({ status: "signing", doing });
    const pending = yield* Tx.submit(calls, { from });
    const sent = { doing, done, pending };
    tell({ status: "pending", ...sent });
    return yield* settle(sent).pipe(
      Effect.catchTag("TxReverted", (error) => explain(error, deadline)),
    );
  });

/** What the account got, read from the transfers of the transaction. */
const received = (
  { from, to, quote }: Order,
  me: Address.Address,
  receipts: ReadonlyArray<Receipt.Receipt>,
) => {
  if (isWrap(from, to)) return quote.amountIn;
  // Ether leaves no log: it is the WETH the router was given, and unwrapped.
  const [token, holder] = to.native ? [WETH, ROUTER] : [to.address, me];
  return Ev.decode(
    Erc20.Transfer,
    receipts.flatMap(({ logs }) => logs),
  )
    .filter((transfer) => transfer.log.address === token && transfer.to === holder)
    .reduce((total, transfer) => total + transfer.value, 0n);
};

/**
 * Swaps, and gives what the account received.
 *
 * A wallet that batches is asked once: approve and swap go as one transaction. Any other wallet
 * approves Permit2 the first time, then signs a permit, which costs nothing, then swaps.
 */
export const swap = (order: Order, me: Address.Address, tell: Tell) =>
  Effect.gen(function* () {
    const { from, to, quote } = order;
    const pair = `${show(quote.amountIn, from.decimals)} ${from.symbol} for ${to.symbol}`;
    const swapping = { from: me, doing: `Swapping ${pair}`, done: `Swapped ${pair}` };
    /** The deadline is read by the clock of the chain, and starts when the wallet is asked. */
    const deadlineFrom = (now: bigint) => now + BigInt(order.seconds);

    if (from.native || isWrap(from, to)) {
      const deadline = deadlineFrom(yield* Call.timestamp);
      const call = yield* swapCall(order, deadline);
      yield* Tx.simulate(call, { from: me });
      return received(order, me, yield* sign([call], { ...swapping, deadline }, tell));
    }

    const token = AnyToken(from.address);
    const { held, permitted, now } = yield* Call.all({
      held: token.allowance(me, PERMIT2),
      permitted: Permit2(PERMIT2).allowance(me, from.address, ROUTER),
      now: Call.timestamp,
    });
    const approve = token.approve(PERMIT2, MAX_UINT256);
    // A token like USDT refuses to change an allowance that is not zero.
    const approvals =
      held >= quote.amountIn ? [] : held === 0n ? [approve] : [token.approve(PERMIT2, 0n), approve];
    const permitting =
      permitted.amount >= quote.amountIn && BigInt(permitted.expiration) > now
        ? []
        : [
            Permit2(PERMIT2).approve(
              from.address,
              ROUTER,
              quote.amountIn,
              Number(now) + THIRTY_DAYS,
            ),
          ];

    // What would fail fails here, before the user signs anything.
    const deadline = deadlineFrom(now);
    const together = [...approvals, ...permitting, yield* swapCall(order, deadline)];
    yield* Tx.simulate(together, { from: me });

    const oneByOne = Effect.gen(function* () {
      for (const approval of approvals) {
        const approving = {
          from: me,
          doing: `Approving ${from.symbol}`,
          done: `${from.symbol} is approved. The swap is left to sign`,
        };
        yield* sign([approval], approving, tell);
      }
      let permit: Hex.Hex | undefined;
      if (permitting.length > 0) {
        tell({ status: "signing", doing: `Allowing the swap of ${from.symbol}` });
        permit = yield* signPermit(order, permitted.nonce, now);
      }
      const deadline = deadlineFrom(yield* Call.timestamp);
      const call = yield* swapCall(order, deadline, permit);
      return yield* sign([call], { ...swapping, deadline }, tell);
    });
    const receipts = yield* sign(together, { ...swapping, deadline }, tell).pipe(
      // The wallet runs one call at a time, or its user declined the upgrade of their account.
      Effect.catchTag("TxUnsupported", () => oneByOne),
    );
    return received(order, me, receipts);
  });
