/**
 * Whether there is a contract where a call is sent. An address with no code takes any call, does
 * nothing, and keeps the ether: what happens to a program whose transport is on another chain
 * than its contracts, or whose address was never set.
 *
 * ```text
 * looked at      the first call of a signature: by Tx.plan for the first signature, by Tx.submit
 *                for a step Tx.plan did not look at, when its turn comes
 * never asked    raw bytes, ether alone, a deployment, an address the chain keeps for itself, a
 *                call sent with an `authorizationList`: its accounts take their code in that very
 *                transaction
 * itself         a call to the account that sends is looked at too, wherever it is in the step: no
 *                call before it gives the account its code. Not when the send does: `Tx.delegate`,
 *                or a signer whose account runs several calls as one (`capabilities.atomic`)
 * delegate       the contract that `Tx.delegate` names, whatever the calls are: an account that takes
 *                the code of an address with none has no contract any more. Not the zero address,
 *                which is how an account stops
 * refused        the zero address, with no question
 *
 * eth_getCode(to, "pending")   code → the contract is there for as long as the transport lives.
 *   0xef0100 ‖ delegate        an account that delegates: the same question for the delegate. The
 *                              account is asked about again the next time: its owner may stop
 *   0x                         → twice more, half a second and a second later, beside eth_chainId
 *     0x each time, and the
 *     chain of the step        → TxNoContract
 *   anything else: code, another
 *   chain, an error, or more
 *   than 2 s for an address    the call is sent: it would have been without the question
 * ```
 */
import { type Duration, Effect, Option } from "effect";
import { fromCode } from "../delegation/code.ts";
import { ask } from "../internal/ask.ts";
import { chainOf } from "../internal/chain.ts";
import { perTransport } from "../internal/perTransport.ts";
import * as Address from "../primitives/Address.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { Sender } from "../signer/service.ts";
import * as Transport from "../transport/service.ts";
import { TxNoContract } from "./errors.ts";
import { Delegating } from "./options.ts";
import type { SendOptions, Step } from "./Tx.ts";

/** The contracts each transport was seen to have, as `chain:address`. */
const known = perTransport(() => new Set<string>());

/** The steps whose first call was looked at when they were planned: a click waits for nothing. */
const planned = new WeakSet<object>();

/** Says that the first call of a step was looked at, whatever was found. */
export const looked = (step: object): void => {
  planned.add(step);
};

/**
 * How the addresses below 2^32 begin. Chains put their own functions there, and some give them no
 * code: staking on Monad and Sei, the bridge of Rootstock. No key and no deployment has one.
 */
const OWN = `0x${"0".repeat(32)}`;

/**
 * Succeeds when it is sure that there is no contract, and fails with what is there when something
 * is. A node behind the others does not have the contract yet, and a wallet may have moved to
 * another chain: a call is refused once neither is so.
 */
const missing = (to: Address.Address, chainId: number) => {
  // the same block as the nonce
  const empty = Effect.flatMap(ask(getCode(to, "pending")), (code) =>
    code === "0x" ? Effect.void : Effect.fail({ delegate: Option.getOrUndefined(fromCode(code)) }),
  );
  const after = (wait: Duration.Input) => Effect.delay(empty, wait);
  const here = Effect.flatMap(ask(ethChainId()), (id) =>
    id === chainId ? Effect.void : Effect.fail("elsewhere" as const),
  );
  return Effect.andThen(
    empty,
    Effect.all([after("500 millis"), after("1 second"), here], {
      concurrency: "unbounded",
      discard: true,
    }),
  );
};

/**
 * The address that has no contract, when a call to `to` would run nothing: `to`, or the one it
 * delegates to. The chain follows one delegation, and not that of a delegate.
 */
const nothingAt = Effect.fnUntraced(function* (
  to: Address.Address,
  chainId: number,
  isDelegate = false,
): Effect.fn.Return<Address.Address | undefined, never, Transport.Transport> {
  const there = known(yield* Transport.Transport);
  const key = `${chainId}:${to}`;
  if (there.has(key)) return undefined;
  const found = yield* Effect.flip(missing(to, chainId)).pipe(
    Effect.timeoutOption("2 seconds"),
    Effect.option,
  );
  if (Option.isNone(found)) return to;
  const why = Option.getOrUndefined(found.value);
  if (why === undefined || why === "elsewhere" || !("delegate" in why)) return undefined;
  if (why.delegate !== undefined) {
    return isDelegate ? to : yield* nothingAt(why.delegate, chainId, true);
  }
  there.add(key);
});

type Calls = Step<unknown, unknown>["calls"];
type Origin = Pick<Step<unknown, unknown>, "from" | "chainId">;

/** A call of a function of a contract. Raw bytes are sent as they are: they may be a note. */
interface Function {
  readonly to: Address.Address;
  readonly value?: bigint | undefined;
}
const isFunction = (call: Calls[number] | undefined): call is Calls[number] & Function =>
  // a deployment has no address
  typeof call?.data === "object" && call.to !== undefined;

/**
 * Whether the account that sends has its code from this very send: it delegates in it, or its
 * signer has it run several calls as one. A wallet that is "ready" to do so upgrades the account for
 * several calls, and for one alone it does not.
 */
const equipped = Effect.fnUntraced(
  function* ({ from, chainId }: Origin, isAlone: boolean) {
    if ((yield* Delegating) !== undefined) return true;
    const { atomic } = yield* (yield* Sender).capabilities(from, chainId);
    return atomic === "supported" || (atomic === "ready" && !isAlone);
  },
  // a signer that does not say: the call is sent
  Effect.timeoutOption("2 seconds"),
  Effect.map(Option.getOrElse(() => true)),
  Effect.orElseSucceed(() => true),
);

const refusal = Effect.fnUntraced(function* (
  { chainId }: Pick<Origin, "chainId">,
  to: Address.Address,
  say: (on: string) => string,
) {
  const name = chainOf(yield* Transport.Transport)?.name;
  const message = say(`on chain ${chainId}${name === undefined ? "" : ` (${name})`}`);
  return yield* new TxNoContract({ to, chainId, message });
});

/**
 * Fails when a call is a function of a contract that is not there. `has` says whether the account that
 * sends has a contract by then, for a call to itself.
 */
const look = Effect.fnUntraced(function* <R>(
  call: Function,
  origin: Origin,
  has: Effect.Effect<boolean, never, R>,
) {
  const { to, value = 0n } = call;
  const { from, chainId } = origin;
  const kept = value > 0n ? " The address would have kept the ether." : "";
  if (to === Address.zero) {
    return yield* refusal(
      origin,
      to,
      () =>
        `There is no contract at the zero address, so the call was not sent.${kept} Was the address of the contract set?`,
    );
  }
  if (to.startsWith(OWN) || (to === from && (yield* has))) return;
  const nothing = yield* nothingAt(to, chainId);
  if (nothing === undefined) return;
  const how =
    "Tx.delegate(contract), piped after the send, gives the account a contract in the same transaction. It takes a signer with a key.";
  return yield* refusal(origin, nothing, (on) => {
    if (nothing !== to) {
      return `${to} is an account that delegates to ${nothing}, and there is no contract at ${nothing} ${on}: the call would have succeeded and done nothing, so it was not sent.${kept}${to === from ? ` ${how}` : ""}`;
    }
    return to === from
      ? `${to} is the account that sends, and it runs no contract ${on}: the call would have succeeded and done nothing, so it was not sent. ${how}`
      : `There is no contract at ${to} ${on}, so the call was not sent.${kept} Check the address and the chain of the transport. If it was just deployed, the node may not have it yet.`;
  });
});

/**
 * Fails when an account would delegate to an address with no contract, and lose the one it runs.
 * `undone` says what was not done.
 */
export const delegable: (
  delegate: Address.Address,
  chainId: number,
  undone: string,
) => Effect.Effect<void, TxNoContract, Transport.Transport> = Effect.fnUntraced(
  function* (delegate, chainId, undone) {
    if (delegate === Address.zero) return;
    if ((yield* nothingAt(delegate, chainId, true)) === undefined) return;
    return yield* refusal(
      { chainId },
      delegate,
      (on) =>
        `There is no contract at ${delegate} ${on}: an account that delegates to it runs nothing, and loses the contract it runs now. ${undone} Deploy the contract on this chain first, or check the address and the chain of the transport.`,
    );
  },
);

/**
 * Fails when the first call of a step is a function of a contract that is not there. The others
 * may be made by those before them, but for the account that sends: no call gives it a contract.
 */
export const deployed: (
  step: Pick<Step<unknown, unknown>, "calls" | "from" | "chainId">,
  fields?: SendOptions["fields"],
) => Effect.Effect<void, TxNoContract, Sender | Transport.Transport> = Effect.fnUntraced(
  function* (step, fields) {
    const { calls } = step;
    const own = [fields].flat()[0];
    // Also when the step was planned: the plan may not have been piped `Tx.delegate`. Without a
    // call nothing delegates, and a deployment or blobs are refused for that alone.
    if (calls[0]?.to !== undefined && own?.sidecar === undefined) {
      const { from, chainId } = step;
      const delegate = (yield* Delegating)?.(from, chainId);
      if (delegate !== undefined) yield* delegable(delegate.address, chainId, "Nothing was sent.");
    }
    if (planned.has(step) || own?.authorizationList !== undefined) return;
    const has = equipped(step, calls.length === 1);
    const [first, ...others] = calls;
    if (isFunction(first)) yield* look(first, step, has);
    const itself = others.filter(isFunction).find(({ to }) => to === step.from);
    const isLookedAt = isFunction(first) && first.to === step.from;
    if (itself !== undefined && !isLookedAt) yield* look(itself, step, has);
  },
);

/**
 * The same for the first call of what nobody here signs. A call of the account to itself is let
 * through: whether its signer gives it a contract is not known.
 */
export const there = (
  first: Calls[number] | undefined,
  origin: Origin,
  fields?: SendOptions["fields"],
): Effect.Effect<void, TxNoContract, Transport.Transport> =>
  isFunction(first) && [fields].flat()[0]?.authorizationList === undefined
    ? look(first, origin, Effect.succeed(true))
    : Effect.void;
