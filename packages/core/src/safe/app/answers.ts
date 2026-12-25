/**
 * What the page around answers, read.
 *
 * | The question                            | What is read of the answer                               |
 * | --------------------------------------- | -------------------------------------------------------- |
 * | `getSafeInfo`                           | the Safe, and whether whoever looks at the page can sign |
 * |                                         | `identity`: which Safe it is, and nothing else           |
 * | `getSafeBalances { currency }`          | its tokens, with what they are worth                     |
 * | `getTxBySafeTxHash { safeTxHash }`      | the state of a transaction, and who signed it            |
 * | `getOffChainSignature`, a hash          | the signature. No answer at all while an owner is missing |
 * | `rpcCall`, an `eth_call` of `VERSION()` | the version of the Safe, when `getSafeInfo` gave none     |
 */
import { Effect, Option, Result, Schema } from "effect";
import { SafeAppError } from "../../internal/safeAppError.ts";
import { type Codec, decodeResult } from "../../internal/codec.ts";
import { nullish } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Safe from "../Safe.ts";
import { SafeApp } from "./service.ts";

/** What tells a Safe from another one, and what its messages are signed as. */
export type Identity = Pick<Safe.Info, "address" | "chainId" | "version">;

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

const identityFields = {
  safeAddress: Address.wireSchema,
  chainId: count,
  version: nullish(Schema.String),
};

/**
 * Which Safe it is, by `getSafeInfo`: all that the wallet takes. A Safe{Wallet} of an older version,
 * or of another network, may not say the rest: the nonce came later than the owners.
 */
export const identity = Effect.map(
  asking("getSafeInfo", Schema.Struct(identityFields))(),
  ({ safeAddress, ...rest }): Identity => ({ address: safeAddress, ...rest }),
);

/** `VERSION()` */
const VERSION = "0xffa1ad74";
/** A text of 32 bytes at most: where it starts, its length, and its bytes. */
const shortText = /^0x0{62}200{62}([0-9a-f]{2})([0-9a-f]{64})$/;
const version = asking("rpcCall", Schema.String.check(Schema.isPattern(shortText)));

/**
 * The Safe with its version, which the hash of a message depends on: the first Safes sign without the
 * chain. Safe{Wallet} did not always say it, and then the Safe does.
 */
export const versioned = (safe: Identity): Effect.Effect<Identity, SafeAppError, SafeApp> =>
  safe.version !== undefined
    ? Effect.succeed(safe)
    : Effect.map(
        version({ call: "eth_call", params: [{ to: safe.address, data: VERSION }, "latest"] }),
        (answer) => {
          const [, size, bytes] = shortText.exec(answer)!;
          const text = Hex.toUtf8Result(`0x${bytes!.slice(0, 2 * Number(`0x${size}`))}`);
          return { ...safe, version: Result.getOrElse(text, () => "") };
        },
      );

const infoSchema = Schema.Struct({
  ...identityFields,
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
