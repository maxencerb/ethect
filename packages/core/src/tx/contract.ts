/**
 * Whether there is a contract where a call is sent. An address with no code takes any call, does
 * nothing, and keeps the ether: what happens to a program whose transport is on another chain
 * than its contracts, or whose address was never set.
 *
 * ```text
 * looked at      the first call of a signature: by Tx.plan for the first signature, by Tx.submit
 *                for a step Tx.plan did not look at, when its turn comes
 * never asked    raw bytes, ether alone, a deployment, a call to the account that sends, an
 *                address the chain keeps for itself, a call sent with an `authorizationList`: its
 *                accounts take their code in that very transaction
 * refused        the zero address, with no question
 *
 * eth_getCode(to, "pending")   code → the contract is there for as long as the transport lives
 *   0x                         → twice more, half a second and a second later, beside eth_chainId
 *     0x each time, and the
 *     chain of the step        → TxNoContract
 *   anything else: code, another
 *   chain, an error, or more
 *   than 2 s for all of it     the call is sent: it would have been without the question
 * ```
 */
import { type Duration, Effect } from "effect";
import type * as Call from "../call/Call.ts";
import { ask } from "../internal/ask.ts";
import { chainOf } from "../internal/chain.ts";
import * as Address from "../primitives/Address.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import * as Transport from "../transport/service.ts";
import { TxNoContract } from "./errors.ts";
import type { SendOptions, Step } from "./Tx.ts";

/** The contracts each transport was seen to have, as `chain:address`. */
const known = new WeakMap<Transport.Transport["Service"], Set<string>>();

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
 * Succeeds when it is sure that there is no contract. A node behind the others does not have the
 * contract yet, and a wallet may have moved to another chain: a call is refused once neither is so.
 */
const missing = (to: Address.Address, chainId: number) => {
  // the same block as the nonce
  const empty = Effect.flatMap(ask(getCode(to, "pending")), (code) =>
    code === "0x" ? Effect.void : Effect.fail("there" as const),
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

const refusal = (
  { to, value = 0n }: { readonly to: Address.Address; readonly value?: bigint | undefined },
  chainId: number,
  name: string | undefined,
) => {
  const on = `on chain ${chainId}${name === undefined ? "" : ` (${name})`}`;
  const kept = value > 0n ? " The address would have kept the ether." : "";
  const message =
    to === Address.zero
      ? `There is no contract at the zero address, so the call was not sent.${kept} Was the address of the contract set?`
      : `There is no contract at ${to} ${on}, so the call was not sent.${kept} Check the address and the chain of the transport. If it was just deployed, the node may not have it yet.`;
  return new TxNoContract({ to, chainId, message });
};

/**
 * Fails when the first call of a step is a function of a contract that is not there. The others
 * may be made by those before them.
 */
export const deployed: (
  step: Pick<Step<unknown, unknown>, "calls" | "from" | "chainId">,
  fields?: SendOptions["fields"],
) => Effect.Effect<void, TxNoContract, Transport.Transport> = Effect.fnUntraced(
  function* (step, fields) {
    if (planned.has(step) || [fields].flat()[0]?.authorizationList !== undefined) return;
    const { from, chainId } = step;
    const call: Call.Call<unknown, unknown, unknown> | undefined = step.calls[0];
    if (typeof call?.data !== "object") return;
    const { to, value } = call;
    // a deployment has no address
    if (to === undefined || to === from) return;
    const transport = yield* Transport.Transport;
    if (to !== Address.zero) {
      if (to.startsWith(OWN)) return;
      const there = known.get(transport) ?? new Set();
      known.set(transport, there);
      const key = `${chainId}:${to}`;
      if (there.has(key)) return;
      const refused = yield* missing(to, chainId).pipe(
        Effect.match({
          onSuccess: () => true,
          onFailure: (why) => {
            if (why === "there") there.add(key);
            return false;
          },
        }),
        Effect.timeoutOption("2 seconds"),
      );
      if (refused._tag === "None" || !refused.value) return;
    }
    return yield* refusal({ to, value }, chainId, chainOf(transport)?.name);
  },
);
