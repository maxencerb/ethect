/** The logs that ether leaves since Glamsterdam, and what a program that reads transfers gets. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Erc20, Erc721, Ev } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { accounts } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Emits, glamsterdam } from "../harness/glamsterdam.ts";

const [alice, bob] = accounts.map(({ address }) => address) as [Address.Address, Address.Address];

const pay = (to: Address.Address, value: bigint, from = alice) =>
  Eth.sendTransactionSync({ from, to, value });

/** What a transfer says, and where its log comes from. */
const told = (events: ReadonlyArray<InstanceType<typeof Erc20.Transfer>>) =>
  events.map(({ from, to, value, log }) => [from, to, value, log.address]);

/** Every transfer but those of ether: what a program that wants tokens writes. */
const tokens = Effect.map(Ev.logs(Erc20.Transfer, { fromBlock: 0n }), (events) =>
  events.filter(({ log }) => log.address !== Ev.ether),
);

anvil(
  "the logs of ether, since Glamsterdam",
  (it) => {
    it.effect("come with the transfers of tokens, unless an address says which", () =>
      Effect.gen(function* () {
        const token = yield* deploy(Emits);
        yield* pay(bob, 5n);
        yield* pay(token, 3n);
        const ether = [
          [alice, bob, 5n, Ev.ether],
          [alice, token, 3n, Ev.ether],
        ];
        const ofToken = [[alice, token, 7n, token]];

        const read = (filter: Ev.Filter<typeof Erc20.Transfer>) =>
          Effect.map(Ev.logs(Erc20.Transfer, { fromBlock: 0n, ...filter }), told);
        // the ether of a transaction is before what its call emits
        assert.deepStrictEqual(yield* read({}), [...ether, ...ofToken]);
        assert.deepStrictEqual(yield* read({ address: Ev.ether }), ether);
        assert.deepStrictEqual(yield* read({ address: Ev.ether, args: { to: bob } }), [ether[0]]);
        assert.deepStrictEqual(yield* read({ address: token }), ofToken);
        assert.deepStrictEqual(told(yield* tokens), ofToken);
      }),
    );

    it.effect("come first in a receipt whose transaction carries ether", () =>
      Effect.gen(function* () {
        const token = yield* deploy(Emits);
        const { logs } = yield* pay(token, 3n);
        assert.deepStrictEqual(told(Ev.decode(Erc20.Transfer, logs)), [
          [alice, token, 3n, Ev.ether],
          [alice, token, 7n, token],
        ]);
      }),
    );

    it.effect("are never the transfer of an NFT, whose fields are all in topics", () =>
      Effect.gen(function* () {
        const { logs } = yield* pay(bob, 5n);
        assert.strictEqual(logs.length, 1);
        assert.deepStrictEqual(Ev.decode(Erc721.Transfer, logs), []);
      }),
    );

    it.effect("are not there for no ether, nor for ether to oneself", () =>
      Effect.gen(function* () {
        assert.deepStrictEqual((yield* pay(bob, 0n)).logs, []);
        assert.deepStrictEqual((yield* pay(alice, 5n)).logs, []);
      }),
    );
  },
  glamsterdam,
);

anvil("the logs of ether, before Glamsterdam", (it) => {
  it.effect("are not there: the same program gives the same tokens", () =>
    Effect.gen(function* () {
      const token = yield* deploy(Emits);
      const { logs } = yield* pay(token, 3n);
      assert.strictEqual(logs.length, 1);
      assert.deepStrictEqual(told(yield* tokens), [[alice, token, 7n, token]]);
      const ether = yield* Ev.logs(Erc20.Transfer, { address: Ev.ether, fromBlock: 0n });
      assert.deepStrictEqual(ether, []);
    }),
  );
});
