import { Effect, Schedule, Schema, Stream } from "effect";
import { Address, Amount, Block, Erc20, type Transport, Tx } from "@ethect/core";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const DECIMALS = 6;

/** Who pays whom, and how much. Plain data: the page keeps it, and a command is given it. */
export const Payment = Schema.Struct({
  from: Address.schema,
  to: Address.schema,
  amount: Schema.BigInt,
});
export type Payment = typeof Payment.Type;

/** What a person types: an address, and dollars. */
export const Typed = Schema.Struct({
  to: Address.schema,
  amount: Amount.schema(DECIMALS).check(Schema.isGreaterThanBigInt(0n)),
});

/** Thousands with commas. `Amount.format` cuts the digits, and it is never rounded up. */
const short = new Intl.NumberFormat("en", { maximumFractionDigits: 20 });
export const dollars = (units: bigint) => `${short.format(Amount.format(units, DECIMALS))} USDC`;

/** What an account holds, at each block. */
export const balances = (account: Address.Address) =>
  Block.watch.pipe(
    // A page that slept finds every block it missed: the last one is enough.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.mapEffect(() => Erc20(USDC).balanceOf(account)),
  );

const transfer = ({ to, amount }: Payment) => Erc20(USDC).transfer(to, amount);

/** Runs the payment on the last block. Nobody signs, and nothing is sent. */
export const check = (payment: Payment) => Tx.simulate(transfer(payment), { from: payment.from });

/** Asks the wallet, and gives what to wait for. */
export const sign = (payment: Payment) => Tx.submit(transfer(payment), { from: payment.from });

/** Waits for the block. The node may be away for a while. */
export const settle = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(
    Effect.retry({
      while: (error) => !Tx.isOutcome(error) && error._tag !== "TxLost",
      schedule: Schedule.spaced("3 seconds"),
    }),
  );

/** What went wrong, for the person in front of the page. */
export const inWords = (error: Tx.Failure<never, Transport.UnknownChain>): string => {
  switch (error._tag) {
    case "SignerRejected":
      return "You refused in your wallet. Nothing was paid";
    case "TxReverted":
      return `USDC refused the payment: ${error.reason.message}`;
    case "TxDropped":
      return "You replaced the payment in your wallet. Nothing was paid";
    case "TxLost":
      return "Nobody can tell what became of the payment. Look at your wallet's activity before you pay again";
    case "TransportError":
      return "The network does not answer. Try again in a moment";
    case "SignerError":
      switch (error.reason._tag) {
        case "InsufficientFunds":
          return "You need some ether to pay for the gas";
        case "Unauthorized":
          return "Your wallet is on another account now. Try again";
        default:
          return error.message;
      }
    default:
      return error.message;
  }
};
