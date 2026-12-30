/**
 * The whole of a transaction that somebody else signs.
 *
 * ```text
 * who sends        `from`, or the first account of the signer. Nobody is asked to sign
 * the contract     whether there is one where the first call goes: contract.ts
 * the gas, the fees, the blobs          as Tx.estimate finds them: estimate.ts
 * the chain        eth_chainId, once per transport
 * the nonce        eth_getTransactionCount(from, "pending"), and the ones after it for a list. A set
 *                  of `fields` with a nonce keeps it, and those after it go on from there
 * ```
 *
 * No nonce is held: the counter of a key in this program does not know of it.
 */
import { Effect, Struct } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import { ask } from "../internal/ask.ts";
import type { Input } from "../internal/calls.ts";
import { chainId } from "../internal/chainId.ts";
import { merge } from "../internal/merge.ts";
import type * as Address from "../primitives/Address.ts";
import { getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import type { SignerError } from "../signer/errors.ts";
import type { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { there } from "./contract.ts";
import { type TxNoContract, TxUnsupported, unsendable } from "./errors.ts";
import { costs } from "./estimate.ts";
import { Delegating, Options } from "./options.ts";
import { origin } from "./simulate/origin.ts";
import type {
  EstimateOptions,
  Fails,
  Fields,
  Given,
  Prepared,
  Reverted,
  Reverts,
  Sendable,
} from "./Tx.ts";

/** Whether the node has to say the first nonce. */
const isAsked = ([first]: ReadonlyArray<Fields>) =>
  first !== undefined && first.nonce === undefined;

/**
 * Gives the whole transaction of a call, for somebody else to sign: a cold wallet, or a service
 * that holds the key. The nonce, the chain, the gas and the fees are in it. A list gives one for each
 * call, with nonces in a row. Nothing is signed, and nothing is sent.
 *
 * The nonce is the next one of the account at this moment, and nobody holds it. Whatever the account
 * sends before this one is signed and sent takes it: this one can then never be mined, and is prepared
 * again. So let nothing else send from the account meanwhile. The fees are those of now too.
 *
 * It is for an account that has a key. A contract signs no transaction: a Safe has `Safe.prepare`, and a
 * smart account `UserOperation.prepare`.
 *
 * What is set in `fields` is kept. The blobs of a `sidecar` are not in the transaction, which has their
 * names: `Blob.attach` puts them beside it once it is signed. It takes no `Tx.delegate`, which signs an
 * authorization: give one that is signed, in `fields.authorizationList`.
 *
 * ```ts
 * // online: the transaction as text, for a file or a QR code
 * const unsigned = yield* Tx.prepare(Erc20(USDC).transfer(to, amount), { from: treasury });
 * const text = yield* Transaction.serialize(unsigned);
 *
 * // where the key is, with no network: look at it, then sign it. `coldSigns` signs 32 bytes
 * const { transaction } = yield* Transaction.parse(text);
 * const digest = yield* Transaction.digest(transaction);
 * const raw = yield* Transaction.serialize(transaction, yield* coldSigns(digest));
 *
 * // online again: is it the one that was asked for, from the right account? Then send it
 * const back = yield* Transaction.parse(raw);
 * const isSame = (yield* Transaction.serialize(back.transaction)) === text;
 * const isOurs = (yield* Transaction.sender(raw)) === treasury;
 * if (isSame && isOurs) yield* Tx.wait(yield* Eth.sendRawTransaction(raw));
 * ```
 *
 * ```text
 * service   Transport, and Sender when no `from` is given
 * RPC       what Tx.estimate asks, then
 *           eth_getTransactionCount(from, "pending"), unless the first nonce is set
 *           eth_chainId, once per transport
 *           eth_getCode where the first call goes, once per contract
 * ```
 */
export const prepare: <
  // One signature, so that the function is read whole where it is given as a value:
  // `call.pipe(Tx.prepare)`.
  const I extends Sendable | ReadonlyArray<Sendable>,
  const O extends EstimateOptions = {},
>(
  calls: I,
  options?: Given<EstimateOptions, O>,
) => Effect.Effect<
  I extends ReadonlyArray<any> ? ReadonlyArray<Prepared> : Prepared,
  // the errors the calls declare
  | Reverted<Reverts<I>>
  // what a type of your own in the calls fails with
  | Fails<I>
  | TxUnsupported
  | TxNoContract
  | SignerError
  | AbiError
  | Transport.Error,
  // who sends is asked of the signer, unless it is given
  Transport.Transport | (O extends { readonly from: Address.Address } ? never : Sender)
> = Effect.fnUntraced(function* (input: Input, given?: EstimateOptions) {
  if ((yield* Delegating) !== undefined) {
    return yield* new TxUnsupported({
      reason: { _tag: "Signing" },
      message:
        "Tx.prepare signs nothing, and Tx.delegate signs an authorization. Sign it with Signer.signAuthorization, and give it in the `authorizationList` of `fields`",
    });
  }
  const calls = Array.isArray(input) ? input : [input];
  const refused = unsendable(calls);
  if (refused !== undefined) return yield* refused;
  const options: EstimateOptions = merge(yield* Options, given);
  const from = yield* origin(options.from, calls);
  const chain = yield* chainId;
  yield* there(calls[0], { from, chainId: chain }, options.fields);
  const { each, others: count } = yield* costs(input, { ...given, from }, (from, fields) =>
    isAsked(fields) ? ask(getTransactionCount(from, "pending")) : Effect.succeed(0),
  );
  let next = count;
  const all = each.map(({ call, fields }): Prepared => {
    const nonce = fields.nonce ?? next;
    next = nonce + 1;
    return { ...call, ...Struct.omit(fields, ["sidecar"]), nonce, chainId: chain };
  });
  return Array.isArray(input) ? all : all[0];
}) as never;
