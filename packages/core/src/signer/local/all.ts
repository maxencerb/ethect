import { Context, Effect, identity, Layer, Option } from "effect";
import { asking, own } from "../../internal/limit.ts";
import type * as Address from "../../primitives/Address.ts";
import { checked } from "../../tx/onSigned.ts";
import { SignerError } from "../errors.ts";
import { Authorizer, type Both, Digests, Sender, Signer } from "../service.ts";
import { delegates } from "../undelegated.ts";
import type { Holds } from "./sender.ts";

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
        reason: { _tag: "Unauthorized" },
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

/** Those of the signers that authorize, as one. */
const authorizing = (built: ReadonlyArray<Authorizer["Service"]>): Authorizer["Service"] => {
  const { accounts, ask } = together(built);
  return {
    accounts,
    signAuthorization: (account, authorization) =>
      ask(account, (authorizer) => authorizer.signAuthorization(account, authorization)),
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
      signsHere: (account) =>
        senders.ask(account, (sender) => sender.signsHere?.(account) ?? Effect.succeed(false)),
      capsFees: (account) =>
        senders.ask(account, (sender) => sender.capsFees?.(account) ?? Effect.succeed(false)),
      delegates: (account) => senders.ask(account, (sender) => delegates(sender, account)),
      // A wallet may now hold an account that only a key held when the program asked.
      submit: own((request) =>
        senders.ask(request.from, (sender) =>
          Effect.flatMap(checked(sender, request, Effect.succeed(request.from), "sent"), () =>
            asking(sender, "submit", request),
          ),
        ),
      ),
      replace: (request) =>
        senders.ask(request.from, (sender) =>
          Effect.flatMap(checked(sender, request, Effect.succeed(request.from)), () =>
            sender.replace(request),
          ),
        ),
      status: (handle) => senders.ask(handle.from, (sender) => sender.status(handle)),
      signTransaction: (account, call, fields, maxima) =>
        senders.ask(account, (sender) =>
          Effect.flatMap(checked(sender, maxima ?? {}, Effect.succeed(account), "signed"), () =>
            sender.signTransaction(account, call, fields, maxima),
          ),
        ),
    },
  };
};

/** Those of the signers that sign digests, as one. */
const digesting = (built: ReadonlyArray<Digests["Service"]>): Digests["Service"] => {
  const { accounts, ask } = together(built);
  return {
    accounts,
    signDigest: (account, digest) => ask(account, (key) => key.signDigest(account, digest)),
  };
};

/** What each signer gives, together: what only some of them give is given for those. */
const merged = (built: ReadonlyArray<Context.Context<Signer | Sender>>) => {
  const { signer, sender } = joined(
    built.map((context) => ({
      signer: Context.get(context, Signer),
      sender: Context.get(context, Sender),
    })),
  );
  const given = <I, S>(service: Context.Service<I, S>): ReadonlyArray<S> =>
    built.flatMap((context) =>
      Option.toArray(Context.getOption(context as Context.Context<never>, service)),
    );
  const authorizers = given(Authorizer);
  const keys = given(Digests);
  return Context.make(Signer, signer).pipe(
    Context.add(Sender, sender),
    authorizers.length === 0 ? identity : Context.add(Authorizer, authorizing(authorizers)),
    keys.length === 0 ? identity : Context.add(Digests, digesting(keys)),
  );
};

/** One of the signers, with what any of them can fail with and need. */
type Built<L extends ReadonlyArray<Layer.Layer<Signer | Sender, any, any>>> = Layer.Layer<
  Signer | Sender,
  Layer.Error<L[number]>,
  Layer.Services<L[number]>
>;

/**
 * Layer: several signers as one: `from` picks the account. Each signs and sends. When some of them
 * are an `Authorizer`, so are they together, for the accounts of those. So for `Digests`.
 */
export const all = <const L extends ReadonlyArray<Layer.Layer<Signer | Sender, any, any>>>(
  signers: L,
): Layer.Layer<
  Signer | Sender | Extract<Layer.Success<L[number]>, Authorizer | Digests>,
  Layer.Error<L[number]>,
  Layer.Services<L[number]>
> =>
  Layer.effectContext(
    Effect.map(
      Effect.forEach(signers as ReadonlyArray<Built<L>>, (signer) => Layer.build(signer)),
      merged,
    ),
  ) as never;
