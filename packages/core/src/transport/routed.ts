import type { Effect } from "effect";
import { madeBy } from "./filters.ts";
import { merged } from "./merged.ts";
import type { Connector, Error, Member, Needs, ProvidesSome, Request } from "./Transport.ts";

/**
 * Transport: several transports for one chain, each request sent where `route` says. The members
 * come built, in the order of the list: each has its `index`, its `name` (the host of its URL, or
 * `<redacted>` for a secret one) and a `request` that goes to that member alone.
 *
 * ```ts
 * optimism.pipe(
 *   Transport.routed(
 *     [Transport.http(url), Transport.http("https://rpc.example-protect.xyz")],
 *     (request, [node, protect]) =>
 *       request.method === "eth_sendRawTransaction" ? protect.request(request) : node.request(request),
 *   ),
 * );
 * ```
 *
 * Nothing is done for `route`: no member is asked a second time and none cools down. It is
 * what `Transport.fallback` and `Transport.weighted` are written with. The members' chain is
 * still checked: one on another chain fails its requests. What is asked of a filter goes to the
 * member that made it, and `route` is not asked: another node may have one of its own under the same
 * id. Subscriptions are held by the
 * first member that can push, and by the next one when its connection is lost.
 */
export const routed = <const Members extends ReadonlyArray<Connector<any, any>>>(
  members: Members,
  route: (
    request: Request,
    members: { readonly [K in keyof Members]: Member },
  ) => Effect.Effect<unknown, Error>,
): Connector<Needs<ReturnType<Members[number]>>, ProvidesSome<Members>> =>
  merged("routed", members, (built) => (request) => {
    const filter = madeBy(built, request);
    return filter === undefined
      ? route(request, built as { readonly [K in keyof Members]: Member })
      : filter.member.request(filter.request);
  });
