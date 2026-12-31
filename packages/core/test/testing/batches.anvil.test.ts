/**
 * What `TestSigner` and `TestWallet` leave behind a batch: nothing. Both put a contract at the
 * account that sends one, and a batch that reverts is run again after its block to say why.
 */
import { assert } from "@effect/vitest";
import { Effect, type Scope } from "effect";
import { type Address, Err, Revert, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { Failed, Probe } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { ANVIL, fees, quickly } from "../tx/kit.ts";

const alice = accounts[0]!;
const bob = accounts[1]!;

const signers: Record<
  string,
  <A, E, R>(
    program: Effect.Effect<A, E, R>,
  ) => Effect.Effect<
    A,
    E | Transport.Error,
    Exclude<R, Signer.Sender | Signer.Signer> | Scope.Scope | Transport.Transport
  >
> = {
  TestSigner: Effect.provide(TestSigner.layer({ atomic: "supported" })),
  TestWallet: (program) =>
    Effect.flatMap(TestWallet.make({ accounts: [alice.address], permitted: true }), (wallet) =>
      Effect.provide(program, Signer.wallet(wallet.provider)),
    ),
};

/** A batch that sets one value after the other. */
const sets = (at: Address.Address, first: bigint, last: bigint) =>
  Tx.submit([Probe(at).set(first), Probe(at).set(last)]);

/** A batch that is mined and reverts. */
const reverting = (at: Address.Address) => {
  // `fail` is a view: sent all the same, as the data it is
  const calls = [Probe(at).set(1n), { to: at, data: Probe.fail() }];
  return Tx.submit(calls, { fields: { gas: 300_000n } }).pipe(
    // the gas is set for `TestSigner`, which estimates it. A wallet takes none, and estimates none
    Effect.catchTag("TxUnsupported", () => Tx.submit(calls)),
  );
};

/** Waits for a batch that reverts, and gives its block. Why is the error of its call, as wallets give it. */
const reverted = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(
    Effect.flip,
    Effect.map((error) => {
      assert.instanceOf(error, Tx.Reverted);
      assert.instanceOf(error.reason, Revert.Unknown);
      assert.instanceOf(Err.decode([Failed], error.reason.data), Failed);
      return error.receipts[0]!.blockNumber;
    }),
  );

const codeOf = Eth.getCode(alice.address, "latest");

for (const [name, provided] of Object.entries(signers)) {
  anvil(`${name}: what a batch leaves`, (it) => {
    it.effect("one that reverts is followed by an empty block, and its account is as before", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        const blockNumber = yield* reverted(yield* reverting(probe));
        assert.strictEqual(yield* Eth.blockNumber(), blockNumber + 1n);
        const after = yield* Eth.getBlockByNumber("latest", false);
        assert.deepStrictEqual(after!.transactions, []);
        assert.strictEqual(yield* codeOf, "0x");
        // the block of the batch still has the code: what is run after it reverts as it did
        assert.notStrictEqual(yield* Eth.getCode(alice.address, blockNumber), "0x");
      }).pipe(provided, quickly),
    );

    it.effect("one that succeeds is followed by none", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        const [receipt] = yield* Tx.wait(yield* sets(probe, 1n, 2n));
        assert.strictEqual(yield* Eth.blockNumber(), receipt!.blockNumber);
        assert.strictEqual(yield* codeOf, "0x");
      }).pipe(provided, quickly),
    );

    it.effect("a batch runs after evm_revert, whether the one before was waited for or not", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        for (const waited of [true, false]) {
          const snapshot = yield* Anvil.snapshot();
          const head = yield* Eth.blockNumber();
          const pending = yield* reverting(probe);
          if (waited) yield* reverted(pending);
          else yield* Effect.repeat(Eth.blockNumber(), { until: (number) => number > head });
          yield* Anvil.revert(snapshot);
          yield* Tx.wait(yield* sets(probe, 7n, 8n));
          assert.strictEqual(yield* Probe(probe).value(), 8n);
          assert.strictEqual(yield* codeOf, "0x");
          yield* Tx.wait(yield* sets(probe, 0n, 0n));
        }
      }).pipe(provided, quickly),
    );

    it.effect(
      "the account takes ether with no gas to spare, and what a snapshot holds is its own",
      () =>
        Effect.gen(function* () {
          const probe = yield* deploy(CompiledProbe);
          yield* reverted(yield* reverting(probe));
          const snapshot = yield* Anvil.snapshot();
          const { status } = yield* Eth.sendTransactionSync({
            from: bob.address,
            to: alice.address,
            value: 1n,
            gas: 21_000n,
          });
          assert.strictEqual(status, "success");
          yield* Tx.wait(yield* sets(probe, 5n, 6n));
          yield* Anvil.revert(snapshot);
          yield* Tx.wait(yield* sets(probe, 5n, 6n));
          assert.strictEqual(yield* codeOf, "0x");
        }).pipe(provided, quickly),
    );

    it.effect("an account that delegates by itself after it (EIP-7702) keeps what it chose", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        yield* reverted(yield* reverting(probe));
        const nonce = Number(yield* Eth.getTransactionCount(alice.address, "latest"));
        const raw = yield* Effect.promise(async () =>
          bob.viem.signTransaction({
            type: "eip7702",
            chainId: ANVIL,
            nonce: 0,
            to: bob.address,
            gas: 100_000n,
            ...fees,
            authorizationList: [
              await alice.viem.signAuthorization!({ address: probe, chainId: ANVIL, nonce }),
            ],
          }),
        );
        yield* Eth.sendRawTransactionSync(raw);
        const chosen = `0xef0100${probe.slice(2).toLowerCase()}`;
        assert.strictEqual(yield* codeOf, chosen);
        yield* Tx.wait(yield* sets(probe, 3n, 4n));
        assert.strictEqual(yield* Probe(probe).value(), 4n);
        assert.strictEqual(yield* codeOf, chosen);
      }).pipe(provided, quickly),
    );

    it.effect("mined while its status is read, the code is back once the wait ends", () =>
      Effect.gen(function* () {
        const node = yield* Transport.Transport;
        const probe = yield* deploy(CompiledProbe);
        yield* Chain.automine(false);
        // a status asks for the receipt twice: the block comes between the two
        let asked = 0;
        const between = Transport.Transport.of({
          ...node,
          request: (method, params) =>
            method === "eth_getTransactionReceipt" && ++asked === 2
              ? Effect.andThen(node.request("anvil_mine", []), node.request(method, params))
              : node.request(method, params),
        });
        yield* Effect.gen(function* () {
          const pending = yield* sets(probe, 7n, 8n);
          asked = 0;
          yield* Tx.wait(pending);
          assert.isAtLeast(asked, 2);
          assert.strictEqual(yield* codeOf, "0x");
        }).pipe(provided, Effect.provideService(Transport.Transport, between));
      }).pipe(quickly),
    );

    it.effect("two that revert one after the other each say why, and a third one runs", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        for (const _ of [1, 2]) yield* reverted(yield* reverting(probe));
        yield* Tx.wait(yield* sets(probe, 5n, 6n));
        assert.strictEqual(yield* Probe(probe).value(), 6n);
      }).pipe(provided, quickly),
    );

    it.effect("on a node that mines on a timer, the account has its code back as well", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        yield* Anvil.setIntervalMining(3600);
        const pending = yield* reverting(probe);
        yield* Chain.mine();
        yield* reverted(pending);
        assert.strictEqual(yield* codeOf, "0x");
      }).pipe(provided, quickly),
    );

    it.effect("where blocks are mined by hand, or not for now, no block is added", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        const byHand = [Chain.automine(false), Anvil.setMiningPaused(true)];
        for (const [index, stop] of byHand.entries()) {
          yield* stop;
          const pending = yield* reverting(probe);
          yield* Chain.mine();
          const head = yield* Eth.blockNumber();
          yield* reverted(pending);
          assert.strictEqual(yield* Eth.blockNumber(), head);
          assert.notStrictEqual(yield* codeOf, "0x");
          // the next one that is mined lets the code go back
          yield* Chain.mine();
          yield* reverted(pending);
          assert.strictEqual(yield* codeOf, "0x");
          if (index === 0) yield* Chain.automine(true);
        }
      }).pipe(provided, quickly),
    );

    it.effect("there, the account has its code back at the latest when the scope closes", () =>
      Effect.gen(function* () {
        const probe = yield* deploy(CompiledProbe);
        yield* Chain.automine(false);
        yield* Effect.gen(function* () {
          const pending = yield* reverting(probe);
          yield* Chain.mine();
          yield* reverted(pending);
          assert.notStrictEqual(yield* codeOf, "0x");
        }).pipe(provided, Effect.scoped, quickly);
        assert.strictEqual(yield* codeOf, "0x");
      }),
    );
  });
}
