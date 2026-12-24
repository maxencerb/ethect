import { Context, Effect, Layer } from "effect";
import type * as Address from "../../primitives/Address.ts";
import { SignerError } from "../errors.ts";
import { type Both, both, Sender, Signer } from "../service.ts";

/** What holds accounts: a `Signer` or a `Sender`. */
interface Holds {
  readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
}

/**
 * Several services of one kind as one. `ask` runs what is asked of an account on the service
 * that holds it: the first one, when several do.
 */
const together = <S extends Holds>(services: ReadonlyArray<S>) => {
  /**
   * The service that holds `account`, each asked in turn for its accounts. One
   * that cannot say what it holds is passed over, and is why nobody was found
   * when no other holds the account.
   */
  const holder = Effect.fnUntraced(function* (account: Address.Address) {
    let silent: SignerError | undefined;
    for (const service of services) {
      const accounts = yield* Effect.catch(service.accounts, (error) => {
        silent ??= error;
        return Effect.succeed<ReadonlyArray<Address.Address>>([]);
      });
      if (accounts.includes(account)) return service;
    }
    return yield* (
      silent ??
      new SignerError({
        reason: "Unauthorized",
        message: `None of the signers holds the account ${account}`,
      })
    );
  });

  return {
    accounts: Effect.map(
      Effect.forEach(services, (service) => service.accounts),
      (held) => [...new Set(held.flat())],
    ),
    /** What is asked of `account`, asked of the service that holds it. */
    ask: <A, E, R>(account: Address.Address, ask: (service: S) => Effect.Effect<A, E, R>) =>
      Effect.flatMap(holder(account), ask),
  };
};

/** Several signers as one: the `Signer` of each and the `Sender` of each, each kind together. */
const joined = (built: ReadonlyArray<Both>): Both => {
  const signers = together(built.map(({ signer }) => signer));
  const senders = together(built.map(({ sender }) => sender));
  return {
    signer: {
      accounts: signers.accounts,
      signMessage: (account, message) =>
        signers.ask(account, (signer) => signer.signMessage(account, message)),
      signTypedData: (account, data) =>
        signers.ask(account, (signer) => signer.signTypedData(account, data)),
    },
    sender: {
      accounts: senders.accounts,
      capabilities: (account, chainId) =>
        senders.ask(account, (sender) => sender.capabilities(account, chainId)),
      submit: (request) => senders.ask(request.from, (sender) => sender.submit(request)),
      replace: (request) => senders.ask(request.from, (sender) => sender.replace(request)),
      status: (handle) => senders.ask(handle.from, (sender) => sender.status(handle)),
      signTransaction: (account, call, fields) =>
        senders.ask(account, (sender) => sender.signTransaction(account, call, fields)),
    },
  };
};

/** One of the signers, with what any of them can fail with and need. */
type Built<L extends ReadonlyArray<Layer.Layer<Signer | Sender, any, any>>> = Layer.Layer<
  Signer | Sender,
  Layer.Error<L[number]>,
  Layer.Services<L[number]>
>;

/** Several signers as one: `from` picks the account. Each signs and sends. */
export const all = <const L extends ReadonlyArray<Layer.Layer<Signer | Sender, any, any>>>(
  ...signers: L
): Layer.Layer<Signer | Sender, Layer.Error<L[number]>, Layer.Services<L[number]>> =>
  both(
    Effect.map(
      Effect.forEach(signers as ReadonlyArray<Built<L>>, (signer) =>
        Effect.map(Layer.build(signer), (context) => ({
          signer: Context.get(context, Signer),
          sender: Context.get(context, Sender),
        })),
      ),
      joined,
    ),
  );
