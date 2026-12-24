import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, type Address, Amount, Deploy, Hash, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import * as Fixture from "../fixtures/contracts/Savings.ts";
import { anvil } from "../harness/anvil.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// The programs of `guides/deploy`, run as the page has them. Only what surrounds them differs: the
// node is anvil, the key is its first, and the bytecode is the one of the fixture.

// --- the page ---------------------------------------------------------------------------------

const signatures = [
  "constructor(string name, uint256 cap) payable",
  "error CapIsZero()",
  "function cap() view returns (uint256)",
  "function raise(uint256 to)",
] as const;

const Savings = Abi.parse(signatures);
const deploySavings = Deploy.parse(signatures, Fixture.creation);

const program = Effect.gen(function* () {
  // signed, sent, in a block: the address of the new contract
  const at = yield* deploySavings("Main", 1_000n).pipe(Tx.send, Effect.flatMap(Deploy.deployed));

  const savings = Savings(at);
  yield* savings.raise(2_000n).pipe(Tx.send);
  return { at, cap: yield* savings.cap() }; // cap: 2000n
});

const open = (name: string, cap: bigint) =>
  deploySavings(name, cap).pipe(
    Tx.send,
    Effect.flatMap(Deploy.deployed),
    Effect.catchReason("TxReverted", "CapIsZero", () => Effect.fail("Give a cap above zero")),
  );

const salt = Hash.keccak256Utf8("savings v1");
const deployment = deploySavings("Main", 1_000n).pipe(Deploy.deterministic(salt));

const ensure = Deploy.find(deployment).pipe(
  Effect.catchTag("NotDeployed", () =>
    // on a chain without the factory: TxNoContract, and nothing is sent
    Tx.send(deployment).pipe(Effect.andThen(Deploy.address(deployment))),
  ),
  // someone else was faster
  Effect.catchReason("TxReverted", "AlreadyDeployed", ({ at }) => Effect.succeed(at)),
);

const fund = Effect.fnUntraced(function* (salt: Hash.Hash, from: Address.Address) {
  const deployment = deploySavings("Main", 2n * Amount.ether).pipe(
    Tx.value(Amount.ether),
    Deploy.deterministic(salt),
  );
  yield* Tx.simulate(deployment, { from }); // no factory: it fails, and nothing is sent
  yield* Tx.send(deployment);
  return yield* Deploy.find(deployment);
});

const together = Effect.fnUntraced(function* (salt: Hash.Hash) {
  const deployment = deploySavings("Main", 1_000n).pipe(Deploy.deterministic(salt));
  const at = yield* Deploy.address(deployment);
  yield* Tx.send([deployment, Savings(at).raise(2_000n)], { batch: "atomic" });
  return at;
});

const rehearse = Effect.fnUntraced(function* (salt: Hash.Hash, from: Address.Address) {
  const deployment = deploySavings("Main", 1_000n).pipe(Deploy.deterministic(salt));
  const at = yield* Deploy.address(deployment);
  const { results } = yield* Tx.simulate([deployment, Savings(at).raise(2_000n)], { from });
  return results; // [at, undefined]
});

// --- what surrounds it ------------------------------------------------------------------------

anvil("guides/deploy", (it) => {
  it.effect("the first program: deployed, used, and read back", () =>
    Effect.gen(function* () {
      const { at, cap } = yield* program;
      assert.strictEqual(cap, 2_000n);
      assert.notStrictEqual(yield* Eth.getCode(at), "0x");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the error of the constructor, and ether for it", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Effect.flip(open("Main", 0n)), "Give a cap above zero");
      const funded = yield* deploySavings("Main", 2n).pipe(Tx.value(1n), Tx.send);
      assert.strictEqual(yield* Eth.getBalance(yield* Deploy.deployed(funded)), 1n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("deployed once, however often it is run, and not on a chain without the factory", () =>
    Effect.gen(function* () {
      const [me] = yield* Eth.accounts();
      const factory = yield* Eth.getCode(Deploy.factory);
      yield* Anvil.setCode(Deploy.factory, "0x");
      const before = yield* Eth.getTransactionCount(me!);
      const error = yield* Effect.flip(ensure);
      assert.strictEqual(error._tag, "TxNoContract");
      assert.strictEqual(yield* Eth.getTransactionCount(me!), before);

      yield* Anvil.setCode(Deploy.factory, factory);
      const at = yield* ensure;
      const sent = yield* Eth.getTransactionCount(me!);
      assert.strictEqual(yield* ensure, at);
      assert.strictEqual(yield* Eth.getTransactionCount(me!), sent);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a run that finds nothing and is beaten to it gives the address all the same", () =>
    Effect.gen(function* () {
      yield* Tx.send(deployment);
      const at = yield* Deploy.address(deployment);
      // what it found a moment ago: no code there
      let asked = 0;
      const late = Effect.updateService(Transport.Transport, ({ request }) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getCode" && asked++ === 0
              ? Effect.succeed("0x")
              : request(method, params),
        }),
      );
      assert.strictEqual(yield* ensure.pipe(late), at);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("with ether: it is there, or it stays with who sends", () =>
    Effect.gen(function* () {
      const [me] = yield* Eth.accounts();
      assert.strictEqual(yield* Eth.getBalance(yield* fund(salt, me!)), Amount.ether);
      yield* Anvil.setCode(Deploy.factory, "0x");
      const sent = yield* Eth.getTransactionCount(me!);
      const error = yield* Effect.flip(fund(Hash.keccak256Utf8("savings v2"), me!));
      assert.strictEqual(error._tag, "AbiError");
      assert.strictEqual(yield* Eth.getTransactionCount(me!), sent);
      assert.strictEqual(yield* Eth.getBalance(Deploy.factory), 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one signature for the deployment and the call that uses it, tried before", () =>
    Effect.gen(function* () {
      const [me] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({ accounts: [me!] });
      const signer = Signer.wallet(wallet.provider);
      const results = yield* rehearse(salt, me!);
      const at = yield* together(salt).pipe(Effect.provide(signer));
      assert.deepStrictEqual(results, [at, undefined]);
      assert.strictEqual(yield* Savings(at).cap(), 2_000n);
    }).pipe(quickly),
  );
});
