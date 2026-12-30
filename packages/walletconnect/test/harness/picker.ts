/** What a page sees of its list of wallets, and of its connection. */
import { Effect, Option, Stream } from "effect";
import * as Connection from "@ethect/core/Connection";
import * as Wallets from "@ethect/core/Wallets";

/** A wallet of the list. */
export const entry = (id: string) => Effect.map(Wallets.find(id), Option.getOrThrow);

/** The code that the list shows for a wallet, once there is one. */
export const code = (id: string) =>
  Effect.flatMap(entry(id), ({ shows }) =>
    shows!.pipe(
      Stream.filter(Option.isSome),
      Stream.map(({ value }) => value),
      Stream.filter((now) => now._tag === "Code"),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    ),
  );

/** The connection, once it is as a test wants it. */
export const state = (wanted: (state: Connection.State) => boolean) =>
  Connection.changes.pipe(Stream.filter(wanted), Stream.runHead, Effect.map(Option.getOrThrow));
