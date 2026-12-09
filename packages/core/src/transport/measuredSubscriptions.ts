/**
 * Metrics for what a transport pushes: `Transport.measuredSubscriptions`, a wrap a program
 * asks for. A program that does not name it ships none of it.
 *
 * ```text
 * a node takes a subscription   `subscriptions`: the first time, and each time after a
 *                               connection was lost
 * it pushes an item             `pushed`
 * ```
 *
 * What is written of a subscription is its kind (`newHeads`, `logs`), the id of its chain and
 * the name of its transport. Never the URL, and never another param: a filter of logs holds
 * addresses.
 */
import { Metric, Stream } from "effect";
import { pushed, subscriptions } from "./metrics.ts";
import type { Wrap } from "./Transport.ts";
import { wrapSubscriptions } from "./wrapSubscriptions.ts";

/**
 * Metrics for the subscriptions of a transport, as a wrap:
 * `base.pipe(Transport.webSocket(url), Transport.measuredSubscriptions)`.
 *
 * Each time a node takes a subscription, `subscriptions` of `Transport.metrics` counts one:
 * when it is first made, and again on each connection that replaces a lost one. Each item the
 * node pushes counts one in `pushed`. Both have the attributes `kind`, the first param of
 * `eth_subscribe` (`newHeads`, `logs`), `chain.id` and `transport`.
 *
 * On a transport that does not push, it does nothing. The requests of a transport,
 * `eth_subscribe` among them, are measured by `Transport.measured`.
 */
export const measuredSubscriptions: Wrap = wrapSubscriptions({
  subscribe: (params, next, { chain, transport }) => {
    const [kind] = params;
    const about = {
      // the name of what is subscribed to, and nothing of what follows it
      kind: typeof kind === "string" ? kind : "unknown",
      "chain.id": String(chain.id),
      transport,
    };
    const taken = Metric.update(Metric.withAttributes(subscriptions, about), 1);
    const item = Metric.update(Metric.withAttributes(pushed, about), 1);
    return next(params).pipe(
      Stream.tap(() => taken),
      Stream.map((opened) => ({ ...opened, items: Stream.tap(opened.items, () => item) })),
    );
  },
});
