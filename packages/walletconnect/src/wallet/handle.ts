/**
 * What a request asks, done with the signer of the program, on the chain of the request.
 *
 * | Method                                 | Done with                                            |
 * | -------------------------------------- | ---------------------------------------------------- |
 * | `eth_accounts`, `eth_requestAccounts`  | the session                                          |
 * | `eth_chainId`                          | the request                                          |
 * | `personal_sign`                        | `Signer.signMessage`                                 |
 * | `eth_signTypedData_v4`                 | `Signer.signTypedData`                               |
 * | `eth_sendTransaction`                  | `Sender.submit`: the hash. A signer that gives a     |
 * |                                        | handle is waited for, until the hash is known. The   |
 * |                                        | tabs of the wallet take turns: see `turns.ts`        |
 * | `eth_signTransaction`                  | `Sender.signTransaction`                             |
 * | `wallet_sendCalls`, and its status     | see `calls.ts`                                       |
 * | `wallet_getCapabilities`               | `Sender.capabilities`, on the chains of the session  |
 * | any other                              | refused, 4200                                        |
 *
 * What signs a transaction is given the limit that is said around the wallet: see `limit.ts`.
 */
import { Effect } from "effect";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import type { Refusal } from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import { quantity } from "../protocol/quantity.ts";
import * as Read from "../protocol/read.ts";
import * as Calls from "./calls.ts";
import { codes, internal, refusal } from "./codes.ts";
import { maxGasPriceOf } from "./maxima.ts";
import { refusing } from "./refusals.ts";
import type { Ask, Request, Wallet } from "./service.ts";
import { inTurn } from "./turns.ts";

const { Sender } = Signer;

/** What `handle` needs: what signs and sends, and the nodes of the chains it does it on. */
type Needs = Wallet | Signer.Signer | Signer.Sender | Transport.Chains;

/** What an app is told: JSON. */
type Result = object | string | number | boolean | null;

/**
 * The hash of what a signer sent. One that gives a handle knows it once the calls are in a block.
 */
const hashOf = (pending: Tx.Pending) => {
  const [hash] = pending._tag === "Transactions" ? pending.hashes : [];
  if (hash !== undefined) return Effect.succeed(hash);
  const unclear = internal(
    "The wallet sent this, and cannot say in which transaction. Look in the wallet before you ask again",
  );
  return Tx.wait(pending).pipe(
    Effect.catch((error) => {
      const [receipt] =
        error._tag === "TxReverted" || error._tag === "TxLost" ? error.receipts : [];
      if (receipt === undefined) return Effect.fail(unclear);
      // A transaction that failed has a hash as well, and the app reads its receipt. The one that
      // carried a call which failed says of itself that it succeeded.
      return receipt.status === "reverted"
        ? Effect.succeed([receipt])
        : Effect.fail(
            internal(
              `The wallet sent this in the transaction ${receipt.transactionHash}, and its signer says that it failed there. Look in the wallet before you ask again`,
            ),
          );
    }),
    Effect.flatMap(([receipt]) =>
      receipt === undefined ? Effect.fail(unclear) : Effect.succeed(receipt.transactionHash),
    ),
  );
};

const transact = Effect.fnUntraced(function* (
  request: Request,
  { call, fields, from, sends }: Extract<Ask, { readonly _tag: "Transaction" }>,
) {
  const sender = yield* Sender;
  const maxGasPrice = yield* maxGasPriceOf(from);
  if (!sends) {
    const signed = yield* Effect.catch(
      sender.signTransaction(from, call, fields, maxGasPrice),
      refusing,
    );
    return signed.raw;
  }
  const { chainId } = request;
  const pending = yield* inTurn(
    request,
    from,
    Effect.catch(
      sender.submit({
        calls: [call],
        atomic: true,
        from,
        chainId,
        fields,
        ...(maxGasPrice !== undefined && { maxGasPrice }),
      }),
      refusing,
    ),
  );
  return yield* hashOf(pending);
});

const capabilities = Effect.fnUntraced(function* ({ params, session }: Request) {
  const [address, chains] = Read.items(params);
  const { accounts } = yield* session.get;
  const account = address === undefined ? accounts[0]?.address : Namespaces.addressOf(address);
  const own = accounts.flatMap((one) => (one.address === account ? [one.chainId] : []));
  if (account === undefined || own.length === 0) {
    return yield* refusal(codes.unauthorized, `This session has no account ${Read.short(address)}`);
  }
  const asked = Read.items(chains).map(Namespaces.chainOf);
  const sender = yield* Sender;
  const said = yield* Effect.forEach(
    asked.length === 0 ? own : own.filter((chainId) => asked.includes(chainId)),
    (chainId) =>
      Effect.map(
        Effect.catch(sender.capabilities(account, chainId), refusing),
        ({ all, atomic }) => [quantity(chainId), { ...all, atomic: { status: atomic } }] as const,
      ),
  );
  return Object.fromEntries(said);
});

const read = Effect.fnUntraced(function* (request: Request) {
  switch (request.method) {
    case "eth_accounts":
    case "eth_requestAccounts": {
      const { accounts } = yield* request.session.get;
      return Namespaces.checksummed(
        accounts.flatMap(({ address, chainId }) => (chainId === request.chainId ? [address] : [])),
      );
    }
    case "eth_chainId":
      return quantity(request.chainId);
    case "wallet_getCallsStatus":
      return yield* Calls.status(request, Read.text(Read.items(request.params)[0]));
    default:
      return yield* capabilities(request);
  }
});

const done = (
  request: Request,
): Effect.Effect<Result, Refusal, Exclude<Needs, Transport.Chains> | Transport.Transport> => {
  const { ask, method } = request;
  switch (ask._tag) {
    case "Message":
      return Effect.catch(Signer.signMessage({ raw: ask.message }, { from: ask.from }), refusing);
    case "TypedData":
      return Effect.catch(Signer.signTypedData(ask.data, { from: ask.from }), refusing);
    case "Transaction":
      return transact(request, ask);
    case "Calls":
      return Calls.send(request, ask);
    case "Read":
      return read(request);
    case "Other":
      return Effect.fail(
        refusal(codes.unsupported, `This wallet does not answer ${Read.short(method)}`),
      );
  }
};

/**
 * Does what a request asks with the signer in context, on the chain of the request, and gives what
 * the app is to be told. It is the work to give to `request.answerWith`, which has it done once:
 * run by itself, it signs each time.
 */
export const handle = (
  request: Request,
): Effect.Effect<object | string | number | boolean | null, Refusal, Needs> =>
  done(request).pipe(
    Transport.on(request.chainId),
    Effect.catchTag("TransportUnknownChain", () =>
      Effect.fail(
        refusal(codes.chainDisconnected, `The wallet has no node on chain ${request.chainId}`),
      ),
    ),
  );

/**
 * Does what a request asks, and tells the app what came of it: after the person said yes. The
 * same as `request.answerWith(handle(request))`, and like it `false` when nobody waited any more,
 * and nothing was done.
 *
 * `true` while the relay is away too, after 5 seconds: the answer is kept, and goes out once the relay
 * is back, for as long as the app waits. `Relay.changes` says where the connection stands.
 */
export const answer = (request: Request): Effect.Effect<boolean, never, Needs> =>
  request.answerWith(handle(request));
