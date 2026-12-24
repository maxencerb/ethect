/**
 * The person at the wallet. A scenario says what they do; who does it is a layer: a script that
 * clicks in the windows of an extension, or a variable a wallet in Node reads.
 */
import { Context, Effect, type Scope } from "effect";

export type Answer = "yes" | "no";

export class User extends Context.Service<
  User,
  {
    /** Gives this answer to every prompt of the wallet, until the scope closes. */
    readonly answers: (answer: Answer) => Effect.Effect<void, never, Scope.Scope>;
    /** Picks an account in the wallet, by its place in `Setting.accounts`. */
    readonly picks: (account: 0 | 1) => Effect.Effect<void>;
    /** Locks the wallet. */
    readonly locks: Effect.Effect<void>;
    /** Types the password. */
    readonly unlocks: Effect.Effect<void>;
  }
>()("@ethect/wallet-tests/suite/User") {}

const answering =
  (answer: Answer) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Scope.Scope> | User> =>
    Effect.scoped(
      Effect.andThen(
        User.use((user) => user.answers(answer)),
        program,
      ),
    );

/** Runs a program while the person says yes to every prompt. */
export const approving = answering("yes");

/** Runs a program while the person says no to every prompt. */
export const refusing = answering("no");
