import { type Duration, Effect, Result } from "effect";
import * as Call from "../../call/Call.ts";
import * as Bytes from "../../crypto/bytes.ts";
import { toCode } from "../../delegation/code.ts";
import type * as Fn from "../../contract/Fn.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { required } from "../../internal/capability.ts";
import { chainId as chainOfTransport } from "../../internal/chainId.ts";
import { miscounted, uncreatable } from "../../internal/fields.ts";
import { unmeasured } from "../../internal/halts.ts";
import { merge } from "../../internal/merge.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import type * as Transport from "../../transport/service.ts";
import { delegable, deployed } from "../../tx/contract.ts";
import { type TxNoContract, TxUnsupported, unsendable } from "../../tx/errors.ts";
import { checked } from "../../tx/onSigned.ts";
import { Delegating, Options } from "../../tx/options.ts";
import type * as Tx from "../../tx/Tx.ts";
import { measured } from "../../tx/why.ts";
import { type SignerRejected, SignerError } from "../errors.ts";
import { Authorizer, Sender, type Signed, Signer, type TypedData } from "../service.ts";
import { signedWithin } from "../timeout.ts";
import { carrying, ownOf, unsigned } from "./authorizations.ts";
import * as Counter from "./counter.ts";
import { feesOf } from "./drafts.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { sender } from "./sender.ts";
import { explained } from "../unsent.ts";
import type { Reverted } from "../../tx/Tx.ts";

const unknown = (message: string) => new SignerError({ reason: { _tag: "Unknown" }, message });

/** The bytes to sign. Half a byte is refused here: each wallet would read it its own way. */
const bytesOf = (
  message: string | { readonly raw: Hex.Hex },
): Effect.Effect<Hex.Hex, SignerError> => {
  if (typeof message === "string") return Effect.succeed(Hex.fromUtf8(message));
  const { raw } = message;
  const read = Bytes.wholeResult(raw);
  return Result.isSuccess(read) ? Effect.succeed(raw) : Effect.fail(unknown(read.failure.message));
};

/** `signMessage` with no time limit: what it takes to have one is left out of a page without it. */
export const signText = (
  message: string | { readonly raw: Hex.Hex },
  from?: Address.Address,
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> =>
  Effect.flatMap(
    Effect.suspend(() => bytesOf(message)),
    (bytes) =>
      Signer.use((signer) =>
        Effect.flatMap(sender(signer, from), (from) => signer.signMessage(from, bytes)),
      ),
  );

/**
 * Signs a message under EIP-191: text as its UTF-8 bytes, `raw` as those bytes. A hash is given as
 * `{ raw: hash }`: as text, the 66 characters it is written with are signed.
 *
 * With a `timeout`, a person who does not answer in time gives one failure: a `Signer.Error`, reason
 * `TimedOut`. A phone over WalletConnect is told of the limit, and drops the question.
 */
export const signMessage = (
  message: string | { readonly raw: Hex.Hex },
  options?: {
    /** The account that signs. Default: the first of the signer. */
    readonly from?: Address.Address;
    /**
     * How long the person has to sign: `"2 minutes"`. No limit by default. Then it fails with a
     * `Signer.Error`, reason `TimedOut`. One that is no duration asks nobody.
     */
    readonly timeout?: Duration.Input;
  },
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> =>
  options?.timeout === undefined
    ? signText(message, options?.from)
    : signedWithin(options.timeout, unknown)(signText(message, options.from));

/**
 * Signs EIP-712 typed data: what a struct of `TypedData.make` writes, whose message the compiler
 * checks, or data that came as JSON. Its `timeout` is as that of `signMessage`.
 */
export const signTypedData = (
  data: TypedData,
  options?: {
    /** The account that signs. Default: the first of the signer. */
    readonly from?: Address.Address;
    /**
     * How long the person has to sign: `"2 minutes"`. No limit by default. Then it fails with a
     * `Signer.Error`, reason `TimedOut`. One that is no duration asks nobody.
     */
    readonly timeout?: Duration.Input;
  },
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> => {
  const signing = Signer.use((signer) =>
    Effect.flatMap(sender(signer, options?.from), (from) => signer.signTypedData(from, data)),
  );
  return options?.timeout === undefined ? signing : signedWithin(options.timeout, unknown)(signing);
};

/**
 * The fields of a transaction in which `from` delegates too (EIP-7702). They hold the
 * authorization, signed for the nonce after the transaction's and after those of the list, and what
 * is decided before it is signed: the nonce, the fees, and the gas that the call takes with the
 * code the account will have. So nothing is signed for a call that would revert, and the sender has
 * nothing left to ask.
 */
const delegating = Effect.fnUntraced(function* (
  from: Address.Address,
  call: Call.Encoded,
  fields: Tx.Fields,
  to: NonNullable<typeof Delegating.Service>,
  { maxGasPrice, maxFee }: Tx.Maxima,
) {
  const chainId = yield* chainOfTransport;
  const own = yield* Effect.fromResult(ownOf(from, chainId, fields));
  const { address, authorize } = to(from, chainId);
  // the fields of a transaction that was signed hold the authorization it has: it is that one
  if (own.at(-1)?.address === address) return fields;
  const next = Effect.flatMap(Counter.of(from, chainId), (counter) =>
    Counter.peek(counter, own.length + 2),
  );
  const nonce = fields.nonce ?? (yield* next);
  const draft = carrying(fields, unsigned(address, chainId));
  const refused = uncreatable(call, draft);
  if (refused !== undefined) return yield* refused;
  const market = yield* Fees.market;
  const under = { [from]: { nonce, code: toCode(address) } };
  const [priced] = yield* Effect.all(
    {
      fees: feesOf(draft, market, maxGasPrice),
      gas: Gas.alone(from, call, draft, market.blockGas, under),
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.flatMap(({ fees, gas }) =>
      Fees.fitted([{ ...fields, ...fees, gas: gas.limit }], [fields], market.base, maxFee),
    ),
    Effect.mapError(explained),
  );
  return { ...carrying(priced!, yield* authorize(nonce + 1 + own.length)), nonce };
});

/**
 * Signs a call as a transaction, and sends nothing. It takes no nonce: two in a row carry the same
 * one, and only one of them can be mined. Give the second one `fields: { nonce: first.nonce + 1 }`.
 * Most browser wallets cannot sign without sending.
 *
 * It looks before it signs, as a send does: with no contract where the call goes it fails with
 * `Tx.NoContract`, and with `Tx.Reverted` for a call that would revert, unless `gas` is set.
 *
 * What is piped around it holds, and its argument wins: `Tx.from`, `Tx.fields`, where a list has
 * one set, `Tx.maxFee`, `Tx.maxGasPrice` and `Tx.delegate`. A capability asked with
 * `Tx.capabilities` is refused, unless it is `optional`: a transaction has no place for one.
 *
 * ```text
 * service   Sender, and Authorizer with `Tx.delegate` around it
 * RPC       what a send asks before it signs: the fees, the gas and the nonce, unless they are set.
 *           eth_getCode where the call goes, the first time: not for ether alone, nor raw bytes,
 *           nor with `deployedLater`
 * ```
 */
export const signTransaction: <const C extends Tx.Sendable>(
  call: C,
  options?: {
    readonly from?: Address.Address;
    readonly fields?: Tx.Fields;
    /**
     * Signs for a contract that is not there yet, the one called or that of `Tx.delegate`: an
     * earlier transaction of a bundle deploys it. Set the `gas`: the node cannot measure it.
     */
    readonly deployedLater?: boolean;
  },
) => Effect.Effect<
  Signed,
  | SignerRejected
  | TxUnsupported
  | TxNoContract
  // the errors the call declares
  | Reverted<C extends { readonly data: Fn.Data<any, infer E, any, any> } ? E : never>
  // what a type of your own in the call fails with
  | (C extends { readonly data: Fn.Data<any, any, any, infer F> } ? F : never)
  | AbiError
  | SignerError
  | Transport.Error,
  Sender | Transport.Transport
> = Effect.fnUntraced(function* (
  call: Call.Call<any, any, any>,
  { deployedLater = false, ...given }: NonNullable<Parameters<typeof signTransaction>[1]> = {},
) {
  const options: Tx.SendOptions = merge(yield* Options, given);
  const lacking = required(options.capabilities);
  if (lacking !== undefined) {
    return yield* new TxUnsupported({
      reason: { _tag: "Capability" },
      message: `A transaction that is signed and not sent has no capability "${lacking}"`,
    });
  }
  const signer = yield* Sender;
  const from = yield* sender(signer, options.from);
  yield* checked(signer, options, Effect.succeed(from), "signed");
  const { fields: set, maxGasPrice, maxFee } = options;
  const maxima: Tx.Maxima = {
    ...(maxGasPrice !== undefined && { maxGasPrice }),
    ...(maxFee !== undefined && { maxFee }),
  };
  const refused = unsendable([call]) ?? miscounted(set, 1);
  if (refused !== undefined) return yield* refused;
  const fields = (Array.isArray(set) ? set[0] : set) ?? {};
  const calls = [call];
  const chainId = yield* chainOfTransport;
  if (!deployedLater) yield* deployed({ calls, from, chainId }, fields);
  const encoded = yield* Call.encode(call);
  const to = yield* Delegating;
  const signing = Effect.flatMap(
    to === undefined ? Effect.succeed(fields) : delegating(from, encoded, fields, to, maxima),
    (fields) => signer.signTransaction(from, encoded, fields, maxima),
  );
  // the gas is measured before anything is signed: the node says there that the call reverts
  return yield* Effect.catchTag(signing, "RpcError", (error) => {
    const failure = unmeasured(error);
    const reverts: Effect.Effect<never, RpcError | Reverted<unknown>, Transport.Transport> =
      failure === undefined
        ? Effect.fail(error)
        : measured({ call: 0, ...failure }, calls, [encoded], from);
    return reverts;
  });
}) as never;

/**
 * Signs that an account runs the code of `delegate` as its own (EIP-7702), for a transaction
 * someone else sends. To hand it over as JSON, encode it with `Authorization.schema` of
 * `@ethect/core/rpc`. In a transaction the account sends itself, `Tx.delegate` signs it, for
 * another nonce.
 *
 * Whoever holds it can send it, until the account uses that nonce. The contract can then move all
 * the account holds, and stays until the account signs for another.
 *
 * Nothing is signed for an address with no contract: the account would lose the contract it runs.
 * It is looked for as for `Tx.delegate`: no answer is no refusal.
 *
 * ```text
 * service   Authorizer, Transport
 * RPC       eth_getTransactionCount of the account, "pending", unless `nonce` is given
 *           eth_getCode of `delegate`, "pending", beside it. Not for the zero address, with
 *           `deployedLater`, or with `everyChain`
 * ```
 */
export const signAuthorization: (
  delegate: Address.Address,
  options?: {
    readonly from?: Address.Address;
    /** The nonce of the account when the chain reads the authorization. Default its next one. */
    readonly nonce?: number;
    /**
     * Signs for chain id 0 rather than the chain of the transport: whoever holds the
     * authorization can use it on every chain where the account is at that nonce.
     */
    readonly everyChain?: boolean;
    /** Signs for a contract that is not there yet: whoever sends it deploys the contract first. */
    readonly deployedLater?: boolean;
  },
) => Effect.Effect<
  Authorization.Authorization,
  SignerRejected | SignerError | TxNoContract | Transport.Error,
  Authorizer | Transport.Transport
> = Effect.fnUntraced(function* (delegate, options = {}) {
  const authorizer = yield* Authorizer;
  const from = yield* sender(authorizer, options.from);
  const { everyChain = false, deployedLater = false } = options;
  const chainId = everyChain ? 0 : yield* chainOfTransport;
  const [nonce] = yield* Effect.all(
    [
      options.nonce === undefined
        ? ask(getTransactionCount(from, "pending"))
        : Effect.succeed(options.nonce),
      everyChain || deployedLater
        ? Effect.void
        : delegable(
            delegate,
            chainId,
            "Nothing was signed. For one that is deployed later, say `deployedLater: true`.",
          ),
    ],
    { concurrency: "unbounded" },
  );
  return yield* authorizer.signAuthorization(from, { chainId, address: delegate, nonce });
});
