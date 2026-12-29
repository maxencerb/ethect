/** Sources of wallets, composed before they are given what they need. */
import { type Signer, Wallets } from "@ethect/core";
import { Effect, type Layer, Schema } from "effect";
import type { HttpClient } from "effect/http";
import { expectType, type Same } from "../assert.js";

// A source that needs a service, and may fail to be built.
declare const Phone: Layer.Layer<Wallets.Wallets, Signer.Error, HttpClient.HttpClient>;

type Needy = Layer.Layer<Wallets.Wallets, Signer.Error, HttpClient.HttpClient>;

export const Every = Wallets.all([Wallets.browser, Phone]);
export const Hosted = Phone.pipe(Wallets.map((wallet) => ({ ...wallet, host: true })));
export const Forgetting = Phone.pipe(Wallets.map(Wallets.revoking));
export const forgetful = (wallet: Wallets.Wallet) => Wallets.revoking(wallet);
export const Together = Wallets.all([Hosted, Wallets.of([])]).pipe(
  Wallets.map((wallet) => ({ ...wallet, disconnect: Effect.void })),
);
expectType<Same<typeof Every, Needy>>();
expectType<Same<typeof Hosted, Needy>>();
expectType<Same<typeof Together, Needy>>();

// Through a function of an application: what the source needs is still in the type.
export const beside = <E, R>(source: Layer.Layer<Wallets.Wallets, E, R>) =>
  Wallets.all([Wallets.browser, source]).pipe(
    Wallets.map((wallet) => ({ ...wallet, host: false })),
  );
export const Beside = beside(Phone);
expectType<Same<typeof Beside, Needy>>();

export const Storage = Wallets.storage;
// what a picker shows, as data of one's own
export const Picker = Schema.Struct({ wallets: Schema.Array(Wallets.Info) });
export const infoOf = (wallet: Wallets.Wallet) => Wallets.info(wallet);
export const found = (id: string) => Wallets.find(id);
export const more = Wallets.more;
export const unread = Effect.flip(Wallets.more);
