/**
 * A Safe{Wallet} page a test controls, around the app it tests: the app speaks the protocol it
 * speaks in production, and the test plays the owners. The Safe is a contract on the node of the
 * test, and its calls run there.
 *
 * The first owner looks at the page, and says yes: with a threshold of 1 a transaction is executed
 * as soon as the app submits it. Above that, `waiting` has it until `confirm` and `execute`. `as`
 * is the page in the browser of another owner.
 *
 * With `queue` for `SafeQueue`, `Safe.waiting` and `Safe.changes` read what the owners were asked.
 *
 * The page has one window, as the real one. A prompt that comes while it is open discards the one
 * in it, and hears itself that it was rejected.
 */
import { Effect, Layer, type Scope } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type { Frame } from "../safe/app/frame.ts";
import { make as speaking } from "../safe/app/messages.ts";
import type { SafeQueue } from "../safe/queue/service.ts";
import type * as Safe from "../safe/Safe.ts";
import * as SafeApp from "../safe/SafeApp.ts";
import type { Transport } from "../transport/service.ts";
import { open, type Options, type Signing, type TestSafeError } from "./safe/page.ts";

export { type Options, type Signing, TestSafeError as Error } from "./safe/page.ts";

/** The page around the app, and the hands of the owners. */
export interface TestSafe {
  /**
   * `SafeApp`, with this page around. Built again, it is the app opened again: the Safe and what
   * waits in it are still there.
   */
  readonly layer: Layer.Layer<SafeApp.SafeApp>;
  /** Where the Safe is. It has nothing: `Anvil.setBalance` gives it ether. */
  readonly address: Address.Address;
  /**
   * Safe{Wallet} in the browser of somebody else, with a window of its own: an owner, or whoever
   * can only look. The Safe and what waits in it are the same.
   */
  readonly as: (user: Address.Address) => TestSafe;
  /**
   * What Safe's service has of the Safe: the transactions the app submitted, and who signed them.
   */
  readonly queue: Layer.Layer<SafeQueue>;
  /** The transactions that wait for an owner, the oldest first. */
  readonly waiting: Effect.Effect<ReadonlyArray<Safe.Status>, TestSafeError>;
  /** The messages that wait for an owner. */
  readonly messages: Effect.Effect<ReadonlyArray<Signing>>;
  /** An owner signs a transaction, by its `safeTxHash`, or a message, by its `id`. */
  readonly confirm: (id: Hash.Hash, owner: Address.Address) => Effect.Effect<void, TestSafeError>;
  /**
   * The last owner who signed executes a transaction, and it gives the hash of the one that ran it.
   * Calls that revert take the whole of it with them: the transaction waits still, as in a Safe.
   * It is in a block by then, unless the node does not mine by itself (`anvil_setAutomine`).
   */
  readonly execute: (id: Hash.Hash) => Effect.Effect<Hash.Hash, TestSafeError>;
  /**
   * Executes a transaction whose calls fail, and whose nonce is used all the same: what becomes
   * of one that has a gas limit of its own. It is in a block by then, as with `execute`.
   */
  readonly fail: (id: Hash.Hash) => Effect.Effect<Hash.Hash, TestSafeError>;
  /**
   * The owners execute an empty transaction in the place of this one, and it is in a block by then.
   * It is `"Replaced"` ten blocks later, which `Anvil.mine(10)` makes.
   */
  readonly reject: (id: Hash.Hash) => Effect.Effect<void, TestSafeError>;
  /**
   * The user goes to another Safe, and the app is not loaded again: Safe{Wallet} does so with a Safe it
   * has shown a moment ago. The app has to be opened again to be in that one. `goTo(page)` is back.
   */
  readonly goTo: (other: TestSafe) => Effect.Effect<void>;
  /**
   * Safe's service is late from now on, until `catchUp`: it says of what runs meanwhile that it was
   * cancelled, as the real one does until it has seen it.
   */
  readonly lag: Effect.Effect<void>;
  /** Safe's service has seen all that ran. */
  readonly catchUp: Effect.Effect<void>;
  /** The user closes the next prompt. */
  readonly refuseNext: Effect.Effect<void>;
  /** The user leaves the next prompt open, until `sign` or `close`. */
  readonly leaveNext: Effect.Effect<void>;
  /**
   * The user chooses "Add to batch" for the next transaction: the window closes, and the app hears
   * nothing. The calls are in no transaction of the Safe.
   */
  readonly batchNext: Effect.Effect<void>;
  /** The user signs in the window that is open. With none, they wait for the next one. */
  readonly sign: Effect.Effect<void>;
  /** The user closes the window that is open. With none, they wait for the next one. */
  readonly close: Effect.Effect<void>;
}

/** The frame of each page, for the user who goes to it. */
const frames = new WeakMap<TestSafe, Frame>();

/**
 * Opens a Safe{Wallet} page over the node of the transport in context, which has to be anvil. The
 * code of the Safe is taken off its address when the scope closes.
 */
export const make = (
  options?: Options,
): Effect.Effect<TestSafe, TestSafeError, Transport | Scope.Scope> =>
  Effect.map(open(options), ({ as, ...first }) => {
    const seen = ({ frame, goTo, hands }: ReturnType<typeof as>): TestSafe => {
      const page: TestSafe = {
        ...hands,
        layer: Layer.effect(SafeApp.SafeApp)(speaking(frame)),
        as: (user) => seen(as(user)),
        goTo: (other) => goTo(frames.get(other) ?? frame),
      };
      frames.set(page, frame);
      return page;
    };
    return seen(first);
  });
