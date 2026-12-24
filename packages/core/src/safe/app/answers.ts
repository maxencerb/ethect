/**
 * What the page around answers, read.
 *
 * | The question                            | What is read of the answer                               |
 * | --------------------------------------- | -------------------------------------------------------- |
 * | `getSafeInfo`                           | the Safe, and whether whoever looks at the page can sign |
 * | `getSafeBalances { currency }`          | its tokens, with what they are worth                     |
 * | `getTxBySafeTxHash { safeTxHash }`      | the state of a transaction, and who signed it            |
 * | `getOffChainSignature`, a hash          | the signature. No answer at all while an owner is missing |
 */
import { Effect, Option, Schema } from "effect";
import { SafeAppError } from "../../internal/safeAppError.ts";
import { type Codec, decodeResult } from "../../internal/codec.ts";
import { nullish } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { SafeApp } from "./service.ts";

/** Asks a question, and reads the answer with a schema. */
export const asking = <S extends Codec>(method: string, schema: S) => {
  const decode = decodeResult(method, schema);
  return (
    params?: unknown,
    options?: Parameters<SafeApp["Service"]["request"]>[2],
  ): Effect.Effect<S["Type"], SafeAppError, SafeApp> =>
    SafeApp.use((app) => app.request(method, params, options)).pipe(
      Effect.flatMap((answer) =>
        Effect.mapError(
          decode(answer),
          (cause) =>
            new SafeAppError({
              reason: { _tag: "Unreadable" },
              message: `Safe{Wallet} answered ${method} in a shape that cannot be read: ${cause.cause.message}`,
              cause,
            }),
        ),
      ),
    );
};

const count = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

const infoSchema = Schema.Struct({
  safeAddress: Address.wireSchema,
  chainId: count,
  version: nullish(Schema.String),
  owners: Schema.Array(Address.wireSchema),
  threshold: count,
  nonce: count,
  modules: nullish(Schema.Array(Address.wireSchema)),
  guard: nullish(Address.wireSchema),
  fallbackHandler: nullish(Address.wireSchema),
  isReadOnly: Schema.Boolean,
});

/** `getSafeInfo` */
export const info = Effect.map(
  asking("getSafeInfo", infoSchema)(),
  ({ isReadOnly, modules = [], safeAddress, ...safe }) => ({
    address: safeAddress,
    ...safe,
    modules,
    readOnly: isReadOnly,
  }),
);

const balancesSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      tokenInfo: Schema.Struct({
        type: Schema.String,
        address: Address.wireSchema,
        name: Schema.String,
        symbol: Schema.String,
        decimals: nullish(count),
        logoUri: nullish(Schema.String),
      }),
      balance: Schema.BigIntFromString,
      fiatBalance: Schema.String,
    }),
  ),
});

/** `getSafeBalances` */
export const balances = asking("getSafeBalances", balancesSchema);

const account = Schema.Struct({ value: Address.wireSchema });

const transactionSchema = Schema.Struct({
  txStatus: Schema.Literals([
    "AWAITING_CONFIRMATIONS",
    "AWAITING_EXECUTION",
    "CANCELLED",
    "FAILED",
    "SUCCESS",
  ]),
  txHash: nullish(Hash.schema),
  detailedExecutionInfo: Schema.Struct({
    safeTxHash: Hash.schema,
    nonce: count,
    confirmationsRequired: count,
    confirmations: Schema.Array(Schema.Struct({ signer: account })),
    signers: Schema.Array(account),
  }),
});
/** A transaction of a Safe, as the page around tells of it. */
export type Transaction = typeof transactionSchema.Type;

/** `getTxBySafeTxHash` */
export const transaction = asking("getTxBySafeTxHash", transactionSchema);

const signature = asking("getOffChainSignature", Hex.schema);

/**
 * `getOffChainSignature`: the signature of a message, by its hash as the Safe signs it. While an
 * owner is missing the page around answers nothing, so nothing is what a late answer means.
 */
export const signed = (
  hash: Hash.Hash,
): Effect.Effect<Option.Option<Hex.Hex>, SafeAppError, SafeApp> =>
  signature(hash, { timeout: "5 seconds" }).pipe(
    Effect.asSome,
    Effect.catchIf(
      (error) => error.reason._tag === "NoAnswer",
      () => Effect.succeedNone,
    ),
  );
