/**
 * The metrics of a transport, each a constant of its own: `Transport.measured` names three of
 * them and `Transport.measuredSubscriptions` the two others, so a program ships the ones of
 * the wrap it names. `Transport.metrics` is all five, for a program that reads them itself.
 */
import { type Duration, Metric } from "effect";

/** The requests that ended: answered, failed or given up. */
export const requests: Metric.Counter<number> = Metric.counter("ethect_transport_requests", {
  description: "The JSON-RPC requests a transport sent",
  incremental: true,
});

/** How long each one took, until it ended. */
export const duration: Metric.Histogram<Duration.Duration> = Metric.timer(
  "ethect_transport_duration",
  { description: "How long a JSON-RPC request took" },
);

/** The requests that failed. */
export const failures: Metric.Counter<number> = Metric.counter("ethect_transport_failures", {
  description: "The JSON-RPC requests of a transport that failed",
  incremental: true,
});

/** The times a node took a subscription. */
export const subscriptions: Metric.Counter<number> = Metric.counter(
  "ethect_transport_subscriptions",
  {
    description: "The times a node took a subscription of a transport",
    incremental: true,
  },
);

/** The items the subscriptions were pushed. */
export const pushed: Metric.Counter<number> = Metric.counter("ethect_transport_pushed", {
  description: "The items the subscriptions of a transport were pushed",
  incremental: true,
});

/**
 * List: the metrics `Transport.measured` and `Transport.measuredSubscriptions` update, for a
 * program that reads them itself.
 */
export const metrics: {
  /**
   * Of `Transport.measured`: the requests that ended, with `rpc.method`, `chain.id`,
   * `transport`, and `outcome`: `ok`, `failure` or `interrupted`.
   */
  readonly requests: Metric.Counter<number>;
  /** Of `Transport.measured`: how long each request took, with the same attributes. */
  readonly duration: Metric.Histogram<Duration.Duration>;
  /**
   * Of `Transport.measured`: the requests that failed, with `rpc.method`, `chain.id`,
   * `transport`, `error` (`RpcError` or `TransportError`), and `error.code` for the error of
   * a node: the first 64 codes of a method each have their own, and the rest are `other`.
   */
  readonly failures: Metric.Counter<number>;
  /**
   * Of `Transport.measuredSubscriptions`: the times a node took a subscription, the first
   * time and each time after a connection was lost, with `kind`, `chain.id` and `transport`.
   */
  readonly subscriptions: Metric.Counter<number>;
  /** Of `Transport.measuredSubscriptions`: the items pushed, with the same attributes. */
  readonly pushed: Metric.Counter<number>;
} = { requests, duration, failures, subscriptions, pushed };
