import { Data, Effect, Schedule } from "effect";
import { Abi, Address, Call, Erc20, Err, Ev, Hex, Signer, Transport, Tx } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";
import { type Deployment, type Token, uniswap } from "./config.ts";
import { AnyToken, Permit2, Router, Weth } from "./contracts.ts";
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
const SENDER = Address.makeUnsafe("0x0000000000000000000000000000000000000001");
const ROUTER = Address.makeUnsafe("0x0000000000000000000000000000000000000002");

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
const signPermit = (deployment: Deployment, { from, quote }: Order, nonce: number, now: bigint) =>
  Effect.gen(function* () {
    const message = {
      details: {
        token: from.address,
        amount: quote.amountIn,
        expiration: Number(now) + THIRTY_DAYS,
        nonce,
      },
      spender: deployment.router,
      sigDeadline: now + 1800n,
    };
    const signature = yield* Signer.signTypedData({
      domain: {
        name: "Permit2",
        chainId: yield* Transport.chainId,
        verifyingContract: deployment.permit2,
      },
      types: permitTypes,
      primaryType: "PermitSingle",
      message,
    });
    return yield* Abi.encode([PermitSingle, Abi.bytes], [message, signature]);
  });

/** The call that swaps, with the permit in front when one was signed. */
const swapCall = (deployment: Deployment, order: Order, deadline: bigint, permit?: Hex.Hex) =>
  Effect.gen(function* () {
    const { from, to, quote, least } = order;
    if (isWrap(from, to)) {
      const weth = Weth(deployment.weth);
      return from.native
        ? weth.deposit().pipe(Tx.value(quote.amountIn))
        : weth.withdraw(quote.amountIn);
    }
    const commands: Array<readonly [command: Hex.Hex, input: Hex.Hex]> = [];
    if (permit) commands.push([PERMIT, permit]);
    if (from.native) {
      commands.push([
        WRAP,
        yield* Abi.encode([Abi.address, Abi.uint256], [ROUTER, quote.amountIn]),
      ]);
    }
    commands.push([
      SWAP,
      yield* Abi.encode(
        [Abi.address, Abi.uint256, Abi.uint256, Abi.bytes, Abi.bool],
        [to.native ? ROUTER : SENDER, quote.amountIn, least, quote.path, !from.native],
      ),
    ]);
    if (to.native) {
      commands.push([UNWRAP, yield* Abi.encode([Abi.address, Abi.uint256], [SENDER, least])]);
    }
    const call = Router(deployment.router).execute(
      Hex.concat(...commands.map(([command]) => command)),
      commands.map(([, input]) => input),
      deadline,
    );
    return from.native ? call.pipe(Tx.value(quote.amountIn)) : call;
  });

/** The swap was mined after its deadline: the router refused it, and nothing was swapped. */
export class SwapTooLate extends Data.TaggedError("SwapTooLate")<{ readonly deadline: bigint }> {}

/** What the page says while a swap goes on: which step, and who is waited for. */
export interface Progress {
  readonly step: "reset" | "approve" | "sign" | "swap";
  /** The transaction to wait for, once the wallet has sent it. */
  readonly pending?: Tx.Pending;
}

/** The errors a swap may revert with, to read a transaction found again after a reload. */
export const swapErrors = Err.of([Router(uniswap.router).execute("0x", [], 0n)]);

/** Waits for what was sent. While nobody can say where it stands, it is asked again. */
export const follow = (pending: Tx.Pending) =>
  Tx.wait(pending, { errors: swapErrors }).pipe(
    Effect.retry({
      while: (error) =>
        !Tx.isOutcome(error) && !(error._tag === "SignerError" && error.reason === "UnknownBatch"),
      schedule: Schedule.spaced("3 seconds"),
    }),
  );

/** A receipt does not say that a swap was too late. The time of its block does. */
const explain = <E>(error: Tx.Reverted<E>, deadline: bigint | undefined) =>
  Effect.gen(function* () {
    const block = error.receipts.at(-1)?.blockNumber;
    if (deadline === undefined || block === undefined) return yield* error;
    const mined = yield* Call.timestamp.pipe(Call.block(block));
    return yield* mined > deadline ? new SwapTooLate({ deadline }) : error;
  });

type SwapServices = Signer.Signer | Signer.Sender | Transport.Transport;

/** What the account got, read from the transfers of the transaction. */
const received = (
  { router, weth }: Deployment,
  { from, to, quote }: Order,
  me: Address.Address,
  receipts: ReadonlyArray<Receipt.Receipt>,
) => {
  if (isWrap(from, to)) return quote.amountIn;
  // Ether leaves no log: it is the WETH the router was given, and unwrapped.
  const [token, holder] = to.native ? [weth, router] : [to.address, me];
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
export const swap = <R = never>(
  deployment: Deployment,
  order: Order,
  report: (progress: Progress) => Effect.Effect<void, never, R>,
) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    const { from, quote } = order;
    const { permit2, router } = deployment;

    /** Sends one step and waits for it. The swap itself has a deadline. */
    const send = <E>(
      step: Progress["step"],
      submit: Effect.Effect<Tx.Pending, E, SwapServices>,
      deadline?: bigint,
    ) =>
      Effect.gen(function* () {
        yield* report({ step });
        const pending = yield* submit;
        yield* report({ step, pending });
        return yield* follow(pending).pipe(
          Effect.catchTag("TxReverted", (error) => explain(error, deadline)),
        );
      });
    const receivedOf = (receipts: ReadonlyArray<Receipt.Receipt>) =>
      received(deployment, order, me, receipts);
    /** The deadline is read by the clock of the chain, and starts when the wallet is asked. */
    const deadlineFrom = (now: bigint) => now + BigInt(order.seconds);

    if (from.native || isWrap(from, order.to)) {
      const deadline = deadlineFrom(yield* Call.timestamp);
      const call = yield* swapCall(deployment, order, deadline);
      yield* Tx.simulate(call, { from: me });
      return receivedOf(yield* send("swap", Tx.submit(call), deadline));
    }

    const token = AnyToken(from.address);
    const { held, permitted, now } = yield* Call.all({
      held: token.allowance(me, permit2),
      permitted: Permit2(permit2).allowance(me, from.address, router),
      now: Call.timestamp,
    });
    const approve = token.approve(permit2, MAX_UINT256);
    // USDT takes a new allowance only from zero.
    const approvals =
      held >= quote.amountIn ? [] : held === 0n ? [approve] : [token.approve(permit2, 0n), approve];
    const permitting =
      permitted.amount >= quote.amountIn && BigInt(permitted.expiration) > now
        ? []
        : [
            Permit2(permit2).approve(
              from.address,
              router,
              quote.amountIn,
              Number(now) + THIRTY_DAYS,
            ),
          ];

    // Everything is run on the node first: a swap that would fail is said before any prompt.
    const call = yield* swapCall(deployment, order, deadlineFrom(now));
    const together = [...approvals, ...permitting, call];
    yield* Tx.simulate(together, { from: me });

    const batched = yield* send("swap", Tx.submit(together), deadlineFrom(now)).pipe(
      // The wallet sends one call at a time, or its user declined to upgrade the account.
      Effect.catchTag("TxUnsupported", () => Effect.succeed(undefined)),
    );
    if (batched) return receivedOf(batched);

    for (const [i, approval] of approvals.entries()) {
      yield* send(i < approvals.length - 1 ? "reset" : "approve", Tx.submit(approval));
    }
    let permit: Hex.Hex | undefined;
    if (permitting.length > 0) {
      yield* report({ step: "sign" });
      permit = yield* signPermit(deployment, order, permitted.nonce, now);
    }
    const deadline = deadlineFrom(yield* Call.timestamp);
    const signed = yield* swapCall(deployment, order, deadline, permit);
    return receivedOf(yield* send("swap", Tx.submit(signed), deadline));
  });
