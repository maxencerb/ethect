import { expect, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { mainnet } from "../../src/chains.ts";
import { Call, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import * as Transports from "../harness/transports.ts";
import { quickly } from "../tx/kit.ts";
import { alice, as, bob, carol, nobody } from "./owners.ts";

const owners = [alice, bob, carol].map(({ address }) => address);
const versions = ["1.4.1", "1.5.0"] as const;

/** The slot every Safe keeps its code in: the singleton. */
const singletonOf = (safe: Parameters<typeof Safe.info>[0]) =>
  Effect.map(Eth.getStorageAt(safe, "0x0", "latest"), (word) => `0x${word.slice(-40)}`);

const isWhereItsSetupSays = (version: (typeof versions)[number], chainId: number) =>
  Effect.gen(function* () {
    const contracts = yield* Safes.published(version);
    const setup = { owners, threshold: 2, version };
    const safe = yield* Safe.predict(setup);
    expect(yield* Eth.getCode(safe, "latest")).toBe("0x");
    yield* Tx.send([yield* Safe.deploy(setup)]);
    expect(yield* Safe.info(safe)).toEqual({
      address: safe,
      chainId,
      version,
      owners,
      threshold: 2,
      nonce: 0,
      modules: [],
      fallbackHandler: contracts.handler,
    });
    // Safe's own service reads the events of the other one, on other chains than Ethereum
    expect(yield* singletonOf(safe)).toBe(
      chainId === 1 ? contracts.singleton : contracts.singletonL2,
    );
    // the same setup is there already: another needs a salt
    expect(yield* Effect.flip(Tx.send([yield* Safe.deploy(setup)]))).toMatchObject({
      _tag: "TxReverted",
    });
    const second = { ...setup, salt: 1n };
    expect(yield* Safe.predict(second)).not.toBe(safe);
    yield* Tx.send([yield* Safe.deploy(second)]);
    expect((yield* Safe.info(yield* Safe.predict(second))).owners).toEqual(owners);
    return safe;
  }).pipe(quickly, as(alice));

/** The node of the test, as the transport of Ethereum. */
const asEthereum = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
    Transport.layer(mainnet.pipe(Transport.http(httpUrl))),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

layer(Layer.provideMerge(asEthereum, Transports.node({ args: ["--chain-id", "1"] })), {
  buildPerTest: true,
  excludeTestServices: true,
  concurrent: true,
})("A new Safe on Ethereum", (it) => {
  it.effect.each(versions)("is where its setup says: %s", (version) =>
    isWhereItsSetupSays(version, 1),
  );
});

/** The code of a contract that calls who runs it, as itself, with its calldata, or reverts. */
const callsItself = "0x365f5f375f5f365f5f305af16016573d5f5f3e3d5ffd5b00";

anvil("A new Safe", (it) => {
  it.effect.each(versions)("is where its setup says: %s", (version) =>
    isWhereItsSetupSays(version, 31337),
  );

  it.effect.each(versions)("runs code of the program once, as itself: %s", (version) =>
    Effect.gen(function* () {
      const contracts = yield* Safes.published(version);
      yield* Anvil.setCode(nobody, callsItself);
      const { data } = yield* Call.encode(Safe.Contract(nobody).enableModule(nobody));
      const init = { to: nobody, data };
      const setup = { owners, threshold: 1, version, init, fallbackHandler: contracts.handler };
      const safe = yield* Safe.predict(setup);
      yield* Tx.send([yield* Safe.deploy(setup)]);
      expect((yield* Safe.info(safe)).modules).toEqual([nobody]);
      expect(yield* singletonOf(safe)).toBe(contracts.singletonL2);
    }).pipe(quickly, as(alice)),
  );

  it.effect("is made and used by one program", () =>
    Effect.gen(function* () {
      yield* Safes.published("1.4.1");
      const setup = { owners: [alice.address], threshold: 1 };
      const safe = yield* Safe.predict(setup);
      yield* Tx.send([yield* Safe.deploy(setup), { to: safe, value: 10n }]);
      const pending = yield* Tx.send([{ to: nobody, value: 4n }]).pipe(
        Effect.provide(Safe.signer(safe)),
      );
      expect(pending).toHaveLength(1);
      expect(yield* Eth.getBalance(safe, "latest")).toBe(6n);
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );
});
