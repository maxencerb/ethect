/** The wallet signer, as an application puts it beside its transport. */
import { type Call, Eip1193, Signer, SignOnly, Transport, type Tx } from "@ethect/core";
import { Effect, Layer } from "effect";
import { expectType, type Same } from "./assert.js";

declare const provider: Eip1193.Provider;

export const signer = Signer.wallet(provider);
// a signer that needs nothing, and that cannot fail to be built
expectType<Same<typeof signer, Layer.Layer<Signer.Signer | Signer.Sender>>>();
expectType<Same<ReturnType<typeof Signer.wallet>, Layer.Layer<Signer.Signer | Signer.Sender>>>();
export const strict = Signer.wallet(provider, { onWrongChain: "fail" });
expectType<Same<typeof strict, typeof signer>>();

// @ts-expect-error a wallet switches or fails: it does not ignore the chain
Signer.wallet(provider, { onWrongChain: "ignore" });
// @ts-expect-error a provider has `request`, `on` and `removeListener`
Signer.wallet({ request: provider.request });
// @ts-expect-error a wallet holds its own key: none is given
Signer.wallet(provider, { privateKey: "0x01" });

// Beside the transport of the application, which stays its node.
export const Dapp = Layer.merge(Eip1193.layer(provider), signer);
expectType<
  Same<
    typeof Dapp,
    Layer.Layer<
      Transport.Transport | Transport.Subscriptions | Call.Reader | Signer.Signer | Signer.Sender
    >
  >
>();

// What a send asks of it, and what it can fail with: every failure is a value.
export const submitted = Effect.gen(function* () {
  const service = yield* Signer.Sender;
  return yield* service.submit({
    calls: [{ to: yield* Signer.address, data: "0x", value: 1n }],
    atomic: false,
    from: yield* Signer.address,
    chainId: yield* Transport.chainId,
  });
}).pipe(
  Effect.catchTag("SignerRejected", () => Effect.succeed("refused" as const)),
  Effect.provide(Dapp),
);
type Submitted = typeof submitted;
expectType<Same<Effect.Success<Submitted>, Tx.Pending | "refused">>();
expectType<Same<Effect.Services<Submitted>, never>>();
// the user's refusal was handled, and the rest is still there to handle
type Failure = Effect.Error<Submitted>;
expectType<Same<Extract<Failure, { readonly _tag: "SignerRejected" }>, never>>();
expectType<Same<Extract<Failure, { readonly _tag: "SignerError" }>, Signer.Error>>();
expectType<Same<Extract<Failure, { readonly _tag: "TxUnsupported" }>, Tx.Unsupported>>();

// A wallet that only signs: a login in the browser, with nothing that sends in the program.
export const login = SignOnly.wallet(provider, { onWrongChain: "fail" });
expectType<Same<typeof login, Layer.Layer<Signer.Signer>>>();
// @ts-expect-error capabilities are asked by a signer that sends
SignOnly.wallet(provider, { capabilitiesRequestTimeout: "1 second" });
