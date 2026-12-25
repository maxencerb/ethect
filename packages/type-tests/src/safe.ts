/** An app in a Safe, as an application writes it: from the entry point of its own. */
import { type Address, Connection, type Err, Signer, Transport, Tx, Wallets } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { type Safe, SafeApp } from "@ethect/core/safe";
import { TestSafe } from "@ethect/core/testing";
import { Effect, Layer, type Option, type Scope, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

type Asking<A> = Effect.Effect<A, SafeApp.Error, SafeApp.SafeApp>;

// --- the layers: one speaks to the page around, the other lists the Safe with the wallets ---
expectType<Same<ReturnType<typeof SafeApp.layer>, Layer.Layer<SafeApp.SafeApp>>>();
expectType<Same<typeof SafeApp.id, "safe">>();
expectType<Same<typeof SafeApp.wallets, Layer.Layer<Wallets.Wallets, never, SafeApp.SafeApp>>>();

const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer()),
  Layer.provideMerge(Wallets.all([SafeApp.wallets, Wallets.browser])),
  Layer.provideMerge(SafeApp.layer()),
  Layer.provideMerge(Transport.layer(base.pipe(Transport.http("https://base.example")))),
  Layer.provide(FetchHttpClient.layer),
);
type Provided = Layer.Success<typeof App>;
expectType<
  Same<Extract<Provided, SafeApp.SafeApp | Signer.Signer>, SafeApp.SafeApp | Signer.Signer>
>();

// @ts-expect-error the page around is trusted by the address of its site
SafeApp.layer({ origins: [/safe\.global/] });
// @ts-expect-error with its scheme: this one names no site, and nobody would be trusted
SafeApp.layer({ origins: ["app.safe.global"] });

// --- the page around ---
expectType<Same<SafeApp.Around["_tag"], "Asking" | "Safe" | "Outside">>();

// --- the Safe, and what it has ---
expectType<Same<typeof SafeApp.info, Asking<SafeApp.Info>>>();
expectType<Same<ReturnType<typeof SafeApp.balances>, Asking<ReadonlyArray<SafeApp.Balance>>>>();
export const enough = Effect.map(
  SafeApp.info,
  ({ owners, readOnly, threshold }) => !readOnly && owners.length >= threshold,
);

// --- where a transaction stands ---
declare const pending: Tx.Pending;
expectType<Same<ReturnType<typeof SafeApp.status>, Asking<Safe.Status>>>();
expectType<
  Same<
    ReturnType<typeof SafeApp.changes>,
    Stream.Stream<Safe.Status, SafeApp.Error, SafeApp.SafeApp>
  >
>();
export const progress = SafeApp.changes(pending, { interval: "10 seconds" }).pipe(
  Stream.map((status) => {
    switch (status._tag) {
      case "Confirming":
        return `${status.confirmedBy.length} of ${status.required} owners signed`;
      case "Confirmed":
        return "ready to execute";
      case "NonceUsed":
        return "over, and not known yet how";
      case "Executed":
      case "Failed":
        return status.hash;
      case "Replaced":
        return "replaced by another transaction";
    }
  }),
);
export const hash = (status: Safe.Status) =>
  // @ts-expect-error one that waits has no transaction hash: only what the owners sign
  status.hash;

// --- a signature that was asked for before ---
expectType<Same<ReturnType<typeof SafeApp.signedMessage>, Asking<Option.Option<`0x${string}`>>>>();
expectType<
  Same<ReturnType<typeof SafeApp.signedTypedData>, Asking<Option.Option<`0x${string}`>>>
>();

// --- the failures ---
export const outside = SafeApp.info.pipe(
  Effect.map(({ address }): Address.Address | undefined => address),
  Effect.catchReason("SafeAppError", "Outside", () => Effect.succeed(undefined)),
);
expectType<
  Same<Extract<Parameters<typeof Err.schema>[0], typeof SafeApp.Error>, typeof SafeApp.Error>
>();

// --- the page of a test ---
expectType<
  Same<
    ReturnType<typeof TestSafe.make>,
    Effect.Effect<TestSafe.TestSafe, TestSafe.Error, Transport.Transport | Scope.Scope>
  >
>();
export const owners = (page: TestSafe.TestSafe, owner: Address.Address) =>
  Effect.gen(function* () {
    const [waiting] = yield* page.waiting;
    if (waiting === undefined) return;
    yield* page.confirm(waiting.safeTxHash, owner);
    return yield* page.execute(waiting.safeTxHash);
  });
