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
 * |                                        | handle is waited for, until the hash is known        |
 * | `eth_signTransaction`                  | `Sender.signTransaction`                             |
 * | `wallet_sendCalls`, and its status     | see `calls.ts`                                       |
 * | `wallet_getCapabilities`               | `Sender.capabilities`, on the chains of the session  |
 * | any other                              | refused, 4200                                        |
 */
import { Effect } from "effect";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import { Refusal } from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import * as Calls from "./calls.ts";
import { codes } from "./codes.ts";
import { refusalOf } from "./refusals.ts";
import type { Ask, Request, Wallet } from "./service.ts";

const { Sender } = Signer;

/** What `handle` needs: what signs and sends, and the nodes of the chains it does it on. */
type Needs = Wallet | Signer.Signer | Signer.Sender | Transport.Chains;

const internal = (message: string) => new Refusal({ code: codes.internal, message });

const signing = <E extends Parameters<typeof refusalOf>[0], A, R>(work: Effect.Effect<A, E, R>) =>
  Effect.mapError(work, (error) => refusalOf(error, false));

/** The hash of what a signer sent. One that gives a handle knows it once the calls are in a block. */
const hashOf = (pending: Tx.Pending) => {
  const [hash] = pending._tag === "Transactions" ? pending.hashes : [];
  if (hash !== undefined) return Effect.succeed(hash);
  const unclear = internal(
    "The wallet sent this, and cannot say in which transaction. Look in the wallet before you ask again",
  );
  return Tx.wait(pending).pipe(
    Effect.catch((error) => {
      const [receipt] = error._tag === "TxReverted" ? error.receipts : [];
      if (receipt === undefined) return Effect.fail(unclear);
      // A transaction that failed has a hash as well, and the app reads its receipt. The one that
      // carried a call which failed says of itself that it succeeded.
      return receipt.status === "reverted"
        ? Effect.succeed([receipt])
        : Effect.fail(
            new Refusal({
              code: codes.reverted,
              message: `execution reverted: it is in the transaction ${receipt.transactionHash}, and failed there`,
            }),
          );
    }),
    Effect.flatMap(([receipt]) =>
      receipt === undefined ? Effect.fail(unclear) : Effect.succeed(receipt.transactionHash),
    ),
  );
};

const transact = Effect.fnUntraced(function* (
  { chainId }: Request,
  { call, fields, from, sends }: Extract<Ask, { readonly _tag: "Transaction" }>,
) {
  const sender = yield* Sender;
  if (!sends) {
    const signed = yield* signing(sender.signTransaction(from, call, fields));
    return signed.raw;
  }
  const pending = yield* sender
    .submit({ calls: [call], atomic: true, from, chainId, fields })
    .pipe(Effect.mapError((error) => refusalOf(error, true)));
  return yield* hashOf(pending);
});

const capabilities = Effect.fnUntraced(function* ({ params, session }: Request) {
  const [address, chains] = Read.items(params);
  const { accounts } = yield* session.get;
  const account = address === undefined ? accounts[0]?.address : Namespaces.addressOf(address);
  const own = accounts.flatMap((one) => (one.address === account ? [one.chainId] : []));
  if (account === undefined || own.length === 0) {
    return yield* new Refusal({
      code: codes.unauthorized,
      message: `This session has no account ${Read.text(address)}`,
    });
  }
  const asked = Read.items(chains).map(Namespaces.chainOf);
  const sender = yield* Sender;
  const said = yield* Effect.forEach(
    asked.length === 0 ? own : own.filter((chainId) => asked.includes(chainId)),
    (chainId) =>
      Effect.map(signing(sender.capabilities(account, chainId)), ({ all, atomic }) => [
        Calls.quantity(chainId),
        { ...all, atomic: { status: atomic } },
      ]),
  );
  return Object.fromEntries(said) as unknown;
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
      return Calls.quantity(request.chainId);
    case "wallet_getCallsStatus":
      return yield* Calls.status(request, Read.text(Read.items(request.params)[0]));
    default:
      return yield* capabilities(request);
  }
});

const done = (
  request: Request,
): Effect.Effect<unknown, Refusal, Exclude<Needs, Transport.Chains> | Transport.Transport> => {
  const { ask, method } = request;
  switch (ask._tag) {
    case "Message":
      return signing(Signer.signMessage({ raw: ask.message }, { from: ask.from }));
    case "TypedData":
      return signing(Signer.signTypedData(ask.data, { from: ask.from }));
    case "Transaction":
      return transact(request, ask);
    case "Calls":
      return Calls.send(request, ask);
    case "Read":
      return read(request);
    case "Other":
      return Effect.fail(
        new Refusal({
          code: codes.unsupported,
          message: `This wallet does not answer ${method}`,
        }),
      );
  }
};

/**
 * Does what a request asks with the signer in context, on the chain of the request, and gives what
 * the app is to be told. It is the work to give to `request.answerWith`, which has it done once: run
 * by itself, it signs each time.
 */
export const handle = (request: Request): Effect.Effect<unknown, Refusal, Needs> =>
  done(request).pipe(
    Transport.on(request.chainId),
    Effect.catchTag("TransportUnknownChain", () =>
      Effect.fail(
        new Refusal({
          code: codes.chainDisconnected,
          message: `The wallet has no node on chain ${request.chainId}`,
        }),
      ),
    ),
  );

/**
 * Does what a request asks, and tells the app what came of it: after the person said yes. The
 * same as `request.answerWith(handle(request))`.
 */
export const answer = (request: Request): Effect.Effect<void, never, Needs> =>
  request.answerWith(handle(request));
