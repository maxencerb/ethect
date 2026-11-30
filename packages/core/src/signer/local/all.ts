import { Context, Effect, Layer } from "effect";
import type * as Address from "../../primitives/Address.ts";
import { SignerError } from "../errors.ts";
import { Signer } from "../service.ts";

type Service = Signer["Service"];

/**
 * Several signers as one. What is asked of an account goes to the signer that
 * holds it: the first one, when several do.
 */
const together = (signers: ReadonlyArray<Service>): Service => {
  /**
   * The signer that holds `account`, each asked in turn for its accounts. One
   * that cannot say what it holds is passed over, and is why nobody was found
   * when no other holds the account.
   */
  const holder = (account: Address.Address) =>
    Effect.gen(function* () {
      let silent: SignerError | undefined;
      for (const signer of signers) {
        const accounts = yield* Effect.catch(signer.accounts, (error) => {
          silent ??= error;
          return Effect.succeed<ReadonlyArray<Address.Address>>([]);
        });
        if (accounts.includes(account)) return signer;
      }
      return yield* (
        silent ??
        new SignerError({
          reason: "Unauthorized",
          message: `None of the signers holds the account ${account}`,
        })
      );
    });

  /** What is asked of `account`, asked of the signer that holds it. */
  const asked = <A, E, R>(
    account: Address.Address,
    ask: (signer: Service) => Effect.Effect<A, E, R>,
  ) => Effect.flatMap(holder(account), ask);

  return {
    accounts: Effect.map(
      Effect.forEach(signers, (signer) => signer.accounts),
      (held) => [...new Set(held.flat())],
    ),
    capabilities: (account, chainId) =>
      asked(account, (signer) => signer.capabilities(account, chainId)),
    submit: (request) => asked(request.from, (signer) => signer.submit(request)),
    status: (handle) => asked(handle.from, (signer) => signer.status(handle)),
    signMessage: (account, message) =>
      asked(account, (signer) => signer.signMessage(account, message)),
    signTypedData: (account, data) =>
      asked(account, (signer) => signer.signTypedData(account, data)),
    signTransaction: (account, call, fields) =>
      asked(account, (signer) => signer.signTransaction(account, call, fields)),
  };
};

/** One of the signers, with what any of them can fail with and need. */
type Built<L extends ReadonlyArray<Layer.Layer<Signer, any, any>>> = Layer.Layer<
  Signer,
  Layer.Error<L[number]>,
  Layer.Services<L[number]>
>;

/** Several signers as one: `from` picks the account. */
export const all = <const L extends ReadonlyArray<Layer.Layer<Signer, any, any>>>(
  ...signers: L
): Layer.Layer<Signer, Layer.Error<L[number]>, Layer.Services<L[number]>> =>
  Layer.effect(Signer)(
    Effect.map(
      Effect.forEach(signers as ReadonlyArray<Built<L>>, (signer) =>
        Effect.map(Layer.build(signer), Context.get(Signer)),
      ),
      together,
    ),
  );
