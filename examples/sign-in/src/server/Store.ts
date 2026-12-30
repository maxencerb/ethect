import { createHash, randomUUID } from "node:crypto";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Clock, Context, Duration, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import type { Address } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";

/** How long a session lasts. */
export const DAY = Duration.days(1);

/** What the database has of an id. Who reads the file finds no id in it, and opens no session. */
const hashOf = (id: string) => createHash("sha256").update(id).digest("hex");

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, address TEXT NOT NULL, until INTEGER NOT NULL
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS following (
    account TEXT NOT NULL, followed TEXT NOT NULL, PRIMARY KEY (account, followed)
  )`;

  return {
    /** Opens a session, and gives its id: whoever has it is the account. */
    open: (address: Address.Address) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const id = randomUUID();
        yield* sql`DELETE FROM sessions WHERE until <= ${now}`;
        yield* sql`INSERT INTO sessions ${sql.insert({
          id: hashOf(id),
          address,
          until: now + Duration.toMillis(DAY),
        })}`;
        return id;
      }),
    accountOf: (id: string) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const [session] = yield* sql<{ address: Address.Address }>`
          SELECT address FROM sessions WHERE id = ${hashOf(id)} AND until > ${now}`;
        return session?.address;
      }),
    close: (id: string) => sql`DELETE FROM sessions WHERE id = ${hashOf(id)}`,

    following: (account: Address.Address) =>
      sql<{ followed: Address.Address }>`
        SELECT followed FROM following WHERE account = ${account} ORDER BY rowid`.pipe(
        Effect.map((rows) => rows.map(({ followed }) => followed)),
      ),
    follow: (account: Address.Address, followed: Address.Address) =>
      sql`INSERT OR IGNORE INTO following ${sql.insert({ account, followed })}`,
    unfollow: (account: Address.Address, followed: Address.Address) =>
      sql`DELETE FROM following WHERE account = ${account} AND followed = ${followed}`,
  };
});

/** The nonces, in a table that several servers can share. */
export const NoncesInSql = Layer.effect(Siwe.Nonces)(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE IF NOT EXISTS nonces (
      nonce TEXT PRIMARY KEY, until BIGINT NOT NULL
    )`;
    const timeToLive = Duration.toMillis("10 minutes");
    const failed = Effect.mapError(
      (cause: Error) => new Siwe.NoncesError({ message: "The database did not answer", cause }),
    );
    return {
      keep: (nonce) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          yield* sql`DELETE FROM nonces WHERE until <= ${now}`; // those nobody used
          yield* sql`INSERT INTO nonces ${sql.insert({ nonce, until: now + timeToLive })}`;
        }).pipe(failed),
      take: (nonce) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          // One step: of two requests with the same nonce, one gets the row.
          const [taken] = yield* sql<{ until: number | string }>`
            DELETE FROM nonces WHERE nonce = ${nonce} RETURNING until`;
          return taken !== undefined && now < Number(taken.until);
        }).pipe(failed),
    };
  }),
);

/** The sessions, and what each account keeps. */
export class Store extends Context.Service<Store, Effect.Success<typeof make>>()("sign-in/Store") {
  /** In one file, the nonces too: a server that restarts forgets nobody. */
  static layer = (filename: string) =>
    Layer.merge(Layer.effect(Store)(make), NoncesInSql).pipe(
      Layer.provide(SqliteClient.layer({ filename })),
    );
}
