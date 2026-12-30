/**
 * How long a withdrawal takes, before there is one: what the portal and its last games say.
 *
 * What comes before the proof is not said here. A claim is about a block of the L2, of some time
 * before it was made, and the L1 knows the number of that block and not its time.
 */
import { Duration, Effect, Option } from "effect";
import { max } from "effect/BigInt";
import { all } from "../../call/all.ts";
import type * as Call from "../../call/Call.ts";
import type * as Chain from "../../chain/Chain.ts";
import { onChain } from "../../internal/onChain.ts";
import type { Transport } from "../../transport/service.ts";
import type { TransportUnknownChain } from "../../transport/unknownChain.ts";
import type { Delays } from "../Withdrawal.ts";
import { WithdrawalUnsupported } from "./errors.ts";
import * as Games from "./games.ts";
import { settings } from "./status.ts";

/** How many games are asked: one alone may be in a dispute, or end sooner than the others. */
const ASKED = 5;

/** How many of the list are looked at, for those of the type that is trusted: anyone adds others. */
const LOOKED = 100;

export const delays: (
  chain: Chain.OpStack,
) => Effect.Effect<
  Delays,
  WithdrawalUnsupported | TransportUnknownChain | Call.Error,
  Call.Reader | Transport
> = Effect.fnUntraced(function* ({ sourceId, opStack: { portal } }) {
  yield* onChain(sourceId, "The portal", "ask for its delays");
  const said = Option.all(
    yield* all({
      registry: settings.registry().at(portal),
      factory: settings.factory().at(portal),
      maturity: settings.maturity().at(portal),
      finality: settings.finality().at(portal),
    }),
  );
  if (Option.isNone(said))
    return yield* new WithdrawalUnsupported({ reason: { _tag: "OldPortal", portal } });
  const { registry, factory, maturity, finality } = said.value;
  const { gameType, count } = yield* all({
    gameType: Games.Registry(registry).respectedGameType(),
    count: Games.Factory(factory).gameCount(),
  });
  if (count === 0n) return {};
  const listed = yield* Games.listed(factory, count - 1n, LOOKED);
  const clocks = yield* Effect.forEach(
    listed.filter(({ type }) => type === gameType).slice(0, ASKED),
    ({ address, createdAt }) =>
      Effect.map(Games.course(registry, address), ({ sound, resolvesAt }) =>
        sound && resolvesAt !== undefined ? [resolvesAt - createdAt] : [],
      ),
    { concurrency: "unbounded" },
  );
  const known = clocks.flat();
  if (known.length === 0) return {};
  const longest = known.reduce((a, b) => max(a, b));
  // the portal wants both delays to be past, and a second more
  const seconds = max(maturity, longest + finality) + 1n;
  return { afterProof: Duration.seconds(Number(seconds)) };
});
