import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { normalize, toCoinType } from "viem/ens";
import { Call, Transport } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Eth } from "../../src/rpc.ts";
import { type Answer, answerOf, type Lookup, lookups } from "../ens/lookups.ts";
import { httpUrl } from "./harness.ts";
import { alone } from "../harness/transports.ts";

// The lookups that are recorded for the unit tests, asked of a real node as they are now: each
// answer is the one viem gives for the same name, from the same node. Mainnet only. The node is
// sent `eth_call`s, and a gateway what any lookup of an offchain name sends it.

const url = httpUrl ?? "";

const names = Ens.layer().pipe(
  Layer.provide(alone(Transport.http(url))),
  // one `eth_call` per lookup, as viem sends them
  Layer.provide(Call.direct),
  Layer.provide(FetchHttpClient.layer),
);

const client = createPublicClient({ chain: mainnet, transport: http(url) });

/** The same lookup through viem, which is given the name normalised. An avatar is not compared: viem asks its URL first. */
const viemAnswer = ({ lookup, args }: Exclude<Lookup, { lookup: "avatar" }>): Promise<Answer> => {
  // viem takes a coin type: the one of the chain, as its own `toCoinType` gives it
  const coinType = (options?: { chainId: number }) =>
    options === undefined ? {} : { coinType: toCoinType(options.chainId) };
  switch (lookup) {
    case "address":
      return client
        .getEnsAddress({ name: normalize(args[0]), ...coinType(args[1]) })
        .then((address) => address?.toLowerCase() ?? null);
    case "coin":
      return client.getEnsAddress({ name: normalize(args[0]), coinType: BigInt(args[1]) });
    case "name":
      return client.getEnsName({ address: args[0] as `0x${string}`, ...coinType(args[1]) });
    case "text":
      return client.getEnsText({ name: normalize(args[0]), key: args[1] });
  }
};

describe.skipIf(httpUrl === undefined)("names on a real node", () => {
  it.live("every recorded lookup answers as viem answers it, today", () =>
    Effect.gen(function* () {
      const chainId = yield* Eth.chainId().pipe(
        Effect.provide(alone(Transport.http(url))),
        Effect.provide(FetchHttpClient.layer),
      );
      if (chainId !== 1)
        return yield* Effect.log(`chain ${chainId} is not mainnet: no name is asked`);
      const different: Array<object> = [];
      for (const [file, lookup] of Object.entries(lookups)) {
        const ours = yield* Effect.provide(answerOf(lookup), names);
        if (lookup.lookup === "avatar") {
          // a URL an image loads, or none
          assert.isTrue(
            ours === null || (typeof ours === "string" && /^(https?:|data:)/.test(ours)),
            file,
          );
          continue;
        }
        // viem says `null` too when the gateway of the name fails: it is asked once more then
        const theirs = yield* Effect.promise(() => viemAnswer(lookup)).pipe(
          Effect.repeat({ until: (theirs) => theirs !== null || ours === null, times: 1 }),
        );
        if (JSON.stringify(ours) !== JSON.stringify(theirs)) different.push({ file, ours, theirs });
        yield* Effect.sleep(200);
      }
      assert.deepStrictEqual(different, []);
    }),
  );
});
