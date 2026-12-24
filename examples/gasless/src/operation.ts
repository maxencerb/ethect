import { Data, Effect, Schema } from "effect";
import { Address, type Call, Erc20, Quantity, Tx } from "@ethect/core";
import { Bundler, EntryPoint, SmartAccount, UserOperation } from "@ethect/core/erc4337";
import { Method, UserOperation as Shapes } from "@ethect/core/rpc";
import { show } from "./amounts.ts";
import { DECIMALS, errors, USDC } from "./contracts.ts";
import { accountOf, type Opened } from "./device.ts";
import { chain, paidBy, type Payer } from "./ethect.ts";

/** Something the person wants done, in words, and the calls that do it. All of them, or none. */
export interface Intent {
  readonly title: string;
  readonly doing: string;
  readonly done: string;
  readonly calls: ReadonlyArray<Call.Call<unknown, unknown>>;
  /** What it takes out of the USDC of the account. */
  readonly spends: bigint;
}

/** What the person agrees to: this very operation is signed, and no other. */
export interface Review {
  readonly intent: Intent;
  readonly payer: Payer;
  readonly operation: UserOperation.Unsigned;
  /** The most the gas can take from their USDC. */
  readonly most: bigint;
}

/** The account cannot pay for the gas beside what it spends. */
export class TooMuch extends Data.TaggedError("TooMuch")<{ readonly message: string }> {}

// Until the library asks a service what it takes for the gas: this is the method of Pimlico.
const Quote = Schema.Struct({
  paymaster: Address.wireSchema,
  /** The gas of the charge itself. */
  postOpGas: Quantity.schema,
  /** Units of the token for one ether. */
  exchangeRate: Quantity.schema,
});
const getTokenQuotes = Method.make()(
  "pimlico_getTokenQuotes",
  [
    Schema.Struct({ tokens: Schema.Array(Address.wireSchema) }),
    Address.wireSchema,
    Quantity.numberSchema,
  ],
  Schema.Struct({ quotes: Schema.NonEmptyArray(Quote) }),
);

const ETHER = 10n ** 18n;
const usdc = Erc20(USDC);

/** The calls as one operation, its gas and its fees known, and paid for. Nobody has signed it. */
export const prepare = (device: Opened, intent: Intent, payer: Payer) =>
  Effect.gen(function* () {
    const account = yield* accountOf(device);
    const { calls, spends } = intent;
    if (payer === "app") {
      const operation = yield* UserOperation.prepareSponsored(account, calls);
      return { intent, payer, operation, most: 0n } satisfies Review;
    }

    // The service is paid out of what the account approves, and what to approve depends on the gas.
    // So the gas is counted with an approval of any amount, then kept for the one of that amount.
    const { quotes } = yield* getTokenQuotes(
      { tokens: [USDC] },
      account.entryPoint.address,
      chain.id,
    ).pipe(Bundler.ask);
    const [{ paymaster, postOpGas, exchangeRate }] = quotes;
    const draft = yield* UserOperation.prepareSponsored(account, [
      usdc.approve(paymaster, 2n ** 256n - 1n),
      ...calls,
    ]);
    const { callGasLimit, verificationGasLimit, preVerificationGas } = draft;
    const { maxFeePerGas, maxPriorityFeePerGas } = draft;
    const gas = callGasLimit + verificationGasLimit + preVerificationGas + postOpGas;
    const most = (gas * maxFeePerGas * exchangeRate) / ETHER + 1n;
    const held = yield* usdc.balanceOf(account.address);
    if (spends + most > held) {
      const text = (amount: bigint) => `${show(amount, DECIMALS)} USDC`;
      const left = held - most;
      return yield* new TooMuch({
        message:
          left > 0n && spends > 0n
            ? `You have ${text(held)}, and the gas can take ${text(most)} of it. Try ${text(left)} or less`
            : `The gas can take ${text(most)}, and you have ${text(held)}`,
      });
    }
    const operation = yield* UserOperation.prepareSponsored(
      account,
      [usdc.approve(paymaster, most), ...calls],
      {
        gas: { callGasLimit, verificationGasLimit, preVerificationGas },
        fees: { maxFeePerGas, maxPriorityFeePerGas },
      },
    );
    return { intent, payer, operation, most } satisfies Review;
  }).pipe(Effect.provide(paidBy(payer)));

/** An operation the person signed, in the words the page shows. */
export const Signed = Schema.Struct({
  operation: Shapes.schema,
  doing: Schema.String,
  done: Schema.String,
});
export type Signed = typeof Signed.Type;

/** Has the person sign what they were shown, with the passkey of this device. */
export const sign = (device: Opened, { operation, intent: { doing, done } }: Review) =>
  Effect.gen(function* () {
    const signed = yield* UserOperation.sign(yield* accountOf(device), operation);
    return { operation: signed, doing, done } satisfies Signed;
  });

/**
 * Sends what was signed, and waits for its block. Doing it again is safe, after a reload or in
 * another tab: it is the same operation, and the chain runs it once.
 */
export const settle = (device: Opened, { operation }: Signed) =>
  Effect.gen(function* () {
    const id = yield* UserOperation.send(EntryPoint.v06, operation);
    // Until `UserOperation.send` gives what `Tx.wait` takes.
    const handle: Tx.Handle = {
      _tag: "Handle",
      kind: "erc4337",
      id,
      from: operation.sender,
      chainId: chain.id,
    };
    return yield* Tx.wait(handle, { errors });
  }).pipe(Effect.provide(SmartAccount.signer(accountOf(device))));
