/**
 * What waits for the person in their wallet.
 *
 * ```text
 * the state is Connecting             "Connect", of the wallet that is asked
 * the connected wallet                what programs wait for there: see `signer/wallet/waiting.ts`
 * several                             the one that was asked last
 *
 * `shows`, of that wallet             followed for as long as the request is there. It shows nothing
 *                                     until it says so
 * nothing waits                       not followed: Coinbase Wallet gives up a request whose popup the
 *                                     browser refused, unless somebody follows it
 * ```
 */
import { Effect, Equivalence, Option, Stream, SubscriptionRef } from "effect";
import { last } from "../../signer/wallet/waiting.ts";
import type { Waiting } from "../Connection.ts";
import type { Wallet } from "../service.ts";
import type { Shown } from "../Wallets.ts";
import type { Kept } from "./kept.ts";

/** A request, and the wallet it waits in. */
interface Request extends Pick<Waiting, "id" | "for"> {
  readonly wallet: Wallet;
}

/** What the wallet of a request has the page show for it, from nothing on. */
const showing = ({ for: what, id, wallet }: Request) =>
  Stream.make(Option.none<Shown>()).pipe(
    Stream.concat(wallet.shows ?? Stream.empty),
    // its request waits all the same, and nobody says any more when what it showed is over
    Stream.catchCause((cause) =>
      Stream.fromEffect(
        Effect.as(
          Effect.logWarning(`The wallet ${wallet.id} broke as it said what to show`, cause),
          Option.none<Shown>(),
        ),
      ),
    ),
    Stream.changesWith(Option.makeEquivalence(Equivalence.strictEqual())),
    Stream.map((shows) => Option.some<Waiting>({ id, wallet: wallet.id, for: what, shows })),
  );

export const waiting = (
  kept: SubscriptionRef.SubscriptionRef<Kept>,
): Stream.Stream<Option.Option<Waiting>> =>
  SubscriptionRef.changes(kept).pipe(
    Stream.changesWith(
      (one, other) => one.asking === other.asking && one.session === other.session,
    ),
    Stream.switchMap(({ asking, session }): Stream.Stream<Request | undefined> => {
      const connect: Request | undefined = asking && {
        id: asking.id,
        wallet: asking.wallet,
        for: "Connect",
      };
      if (session === undefined) return Stream.make(connect);
      const { provider, wallet } = session;
      return Stream.map(last(provider), (asked) =>
        asked === undefined || (connect !== undefined && connect.id > asked.id)
          ? connect
          : { ...asked, wallet },
      );
    }),
    Stream.changesWith((one, other) => one?.id === other?.id),
    Stream.switchMap((request) =>
      request === undefined ? Stream.make(Option.none()) : showing(request),
    ),
  );
