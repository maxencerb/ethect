import { Effect } from "effect";
import * as Call from "../../call/Call.ts";
import { toCode } from "../../delegation/code.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import { required } from "../../internal/capability.ts";
import { chainId as chainOfTransport } from "../../internal/chainId.ts";
import { miscounted, uncreatable } from "../../internal/fields.ts";
import { merge } from "../../internal/merge.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import type * as Transport from "../../transport/service.ts";
import { delegable } from "../../tx/contract.ts";
import { type TxNoContract, TxUnsupported } from "../../tx/errors.ts";
import { Delegating, Options } from "../../tx/options.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import { Authorizer, Sender, type Signed, Signer, type TypedData } from "../service.ts";
import { carrying, ownOf, unsigned } from "./authorizations.ts";
import * as Counter from "./counter.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { sender } from "./sender.ts";
import { explained } from "../unsent.ts";

/**
 * Signs a message under EIP-191: text as its UTF-8 bytes, `raw` as those bytes. A hash is given as
 * `{ raw: hash }`: as text, the 66 characters it is written with are signed.
 */
export const signMessage = (
  message: string | { readonly raw: Hex.Hex },
  options: { readonly from?: Address.Address } = {},
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> =>
  Signer.use((signer) =>
    Effect.flatMap(sender(signer, options.from), (from) =>
      signer.signMessage(from, typeof message === "string" ? Hex.fromUtf8(message) : message.raw),
    ),
  );

/**
 * Signs EIP-712 typed data: what a struct of `TypedData.make` writes, whose message the compiler
 * checks, or data that came as JSON.
 */
export const signTypedData = (
  data: TypedData,
  options: { readonly from?: Address.Address } = {},
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> =>
  Signer.use((signer) =>
    Effect.flatMap(sender(signer, options.from), (from) => signer.signTypedData(from, data)),
  );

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
  const { fees, gas } = yield* Effect.mapError(
    Effect.all(
      {
        fees: Fees.of(draft, market),
        gas: Gas.alone(from, call, draft, market.blockGas, under),
      },
      { concurrency: "unbounded" },
    ),
    explained,
  );
  const signed = carrying(fields, yield* authorize(nonce + 1 + own.length));
  return { ...signed, ...fees, nonce, gas: gas.limit };
});

/**
 * Signs a call as a transaction, and sends nothing. Most browser wallets cannot.
 *
 * What is piped around it holds, and its argument wins: `Tx.from`, `Tx.fields`, where a list has
 * one set, and `Tx.delegate`. A capability asked with `Tx.capabilities` is refused, unless
 * it is `optional`: a transaction has no place for one.
 *
 * ```text
 * service   Sender, and Authorizer with `Tx.delegate` around it
 * RPC       what a send asks before it signs: the fees, the gas and the nonce, unless they are set
 * ```
 */
export const signTransaction: (
  call: Call.Call<any, any>,
  options?: { readonly from?: Address.Address; readonly fields?: Tx.Fields },
) => Effect.Effect<
  Signed,
  SignerRejected | TxUnsupported | AbiError | SignerError | Transport.Error,
  Sender | Transport.Transport
> = Effect.fnUntraced(function* (call, given) {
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
  const encoded = yield* Call.encode(call);
  const { fields: set } = options;
  const refused = miscounted(set, 1);
  if (refused !== undefined) return yield* refused;
  const fields = (Array.isArray(set) ? set[0] : set) ?? {};
  const to = yield* Delegating;
  return yield* signer.signTransaction(
    from,
    encoded,
    to === undefined ? fields : yield* delegating(from, encoded, fields, to),
  );
});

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
