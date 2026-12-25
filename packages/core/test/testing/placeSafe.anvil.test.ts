import { createRequire } from "node:module";
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Safe } from "../../src/safe.ts";
import { deployments, multiSendCallOnly } from "../../src/safe/deployments.ts";
import { AnvilNode, TestSigner } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { glamsterdam } from "../harness/glamsterdam.ts";

const require = createRequire(import.meta.url);
const packages = {
  "1.4.1": "@safe-global/safe-contracts",
  "1.5.0": "@safe-global/safe-smart-account",
};
/** The creation code of a contract, from the package Safe publishes. */
const from = (version: keyof typeof packages) => (contract: string) =>
  require(`${packages[version]}/build/artifacts/contracts/${contract}.json`).bytecode as string;
const [alice, bob] = TestSigner.accounts;

anvil("AnvilNode.placeSafe", (it) => {
  for (const version of ["1.4.1", "1.5.0"] as const) {
    it.effect(`has every contract of ${version} where Safe published it, and a Safe is made`, () =>
      Effect.gen(function* () {
        const { proxy: _, ...at } = deployments[version];
        yield* AnvilNode.placeSafe(from(version), { version });
        for (const address of [...Object.values(at), multiSendCallOnly[version][0]!]) {
          assert.notStrictEqual(yield* Eth.getCode(address as typeof alice, "latest"), "0x");
        }
        const setup = { owners: [alice, bob], threshold: 2, version };
        yield* Tx.send([yield* Safe.deploy(setup)]).pipe(Effect.provide(TestSigner.layer()));
        assert.strictEqual((yield* Safe.info(yield* Safe.predict(setup))).threshold, 2);
      }),
    );
  }

  it.effect("leaves what is there, and the nonces of the first accounts", () =>
    Effect.gen(function* () {
      yield* AnvilNode.placeSafe(from("1.4.1"));
      const block = yield* Eth.blockNumber();
      yield* AnvilNode.placeSafe(from("1.4.1"));
      assert.strictEqual(yield* Eth.blockNumber(), block);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), 0);
    }),
  );

  it.effect("sends nothing when the code is of another version, no hex, or not there", () =>
    Effect.gen(function* () {
      const read = [
        from("1.5.0"),
        () => "no hex",
        () => {
          throw new Error("no such package");
        },
      ];
      const said = yield* Effect.forEach(read, (read) => Effect.flip(AnvilNode.placeSafe(read)));
      assert.deepStrictEqual(
        said.map(({ _tag, message }) => [_tag, message]),
        [
          ["AnvilError", "The code of Safe.sol/Safe is not that of Safe 1.4.1"],
          ["AnvilError", "The code of Safe.sol/Safe is not that of Safe 1.4.1"],
          ["AnvilError", "The code of Safe.sol/Safe could not be read"],
        ],
      );
      assert.strictEqual(yield* Eth.blockNumber(), 0n);
    }),
  );
});

const roomy = { args: [...glamsterdam.args!, "--gas-limit", "200000000"] };

anvil(
  "AnvilNode.placeSafe, since Glamsterdam",
  (it) => {
    it.effect("fails when a contract takes more gas than a block of the node has", () =>
      Effect.gen(function* () {
        const failed = yield* Effect.flip(AnvilNode.placeSafe(from("1.4.1")));
        assert.strictEqual(failed._tag, "AnvilError");
        assert.match(failed.message, /^Safe\.sol\/Safe could not be published.*--gas-limit/);
      }),
    );
  },
  glamsterdam,
);

anvil(
  "AnvilNode.placeSafe, since Glamsterdam, with blocks as large as those of Ethereum",
  (it) => {
    it.effect("has the contracts, and a Safe is made", () =>
      Effect.gen(function* () {
        yield* AnvilNode.placeSafe(from("1.4.1"));
        const setup = { owners: [alice, bob], threshold: 2 };
        yield* Tx.send([yield* Safe.deploy(setup)]).pipe(Effect.provide(TestSigner.layer()));
        assert.strictEqual((yield* Safe.info(yield* Safe.predict(setup))).threshold, 2);
      }),
    );
  },
  roomy,
);
