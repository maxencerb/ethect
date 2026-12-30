/**
 * The whole of a transaction that somebody else signs.
 *
 * ```text
 * who sends        `from`, or the first account of the signer. Nobody is asked to sign
 * the contract     whether there is one where the first call goes: contract.ts
 * the gas, the fees, the blobs          as Tx.estimate finds them: estimate.ts
 * the chain        eth_chainId, once per transport
 * the nonce        eth_getTransactionCount(from, "pending"), and the ones after it for a list. A set
 *                  of `fields` with a nonce keeps it, and those after it go on from there. After a
 *                  call that carries authorizations it has to be set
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
import { elsewhere } from "../signer/local/authorizations.ts";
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

/** The nonce of a call after one that carries authorizations: any of them may have taken it. */
const unnumbered = (index: number) =>
  new TxUnsupported({
    reason: { _tag: "Signing" },
    message: `calls[${index}] comes after a call with an \`authorizationList\`, and each authorization of the account itself takes a nonce too: set the \`nonce\` of calls[${index}] in \`fields\`. It is the nonce of the call before it, plus one, plus one for each authorization there that the account signed`,
  });

/**
 * Gives the whole transaction of a call, for somebody else to sign: a cold wallet that is offline, or
 * a service that holds the key. The nonce, the chain, the gas and the fees are in it. A list gives one
 * for each call, with nonces in a row. Nothing is signed, and nothing is sent.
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
 * authorization: give one that is signed, in `fields.authorizationList`. One of the account itself is
 * signed for the nonce after the one of its transaction, and takes that nonce: the next call of a list
 * needs a `nonce` in its fields.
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
  let next: number | undefined = count;
  const all: Array<Prepared> = [];
  for (const [index, { call, fields }] of each.entries()) {
    const nonce: number | undefined = fields.nonce ?? next;
    if (nonce === undefined) return yield* unnumbered(index);
    const { authorizationList = [] } = fields;
    for (const [at, authorization] of authorizationList.entries()) {
      yield* Effect.fromResult(elsewhere(at, authorization, chain));
    }
    // who signed an authorization takes the curve to say, and one of the account takes a nonce too
    next = authorizationList.length > 0 ? undefined : nonce + 1;
    all.push({ ...call, ...Struct.omit(fields, ["sidecar"]), nonce, chainId: chain });
  }
  return Array.isArray(input) ? all : all[0];
}) as never;
