import { assert } from "@effect/vitest";
import { Effect, Logger, Stream } from "effect";
import { Abi, type Address, Call, Ev, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token, Vault as VaultFixture } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { anvil, everyTransport } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice } from "../signer/local/kit.ts";
import { eventually, quickly, sendNow } from "../tx/kit.ts";

// The program of `guides/events`, run as the page has it, once per transport: polled over
// HTTP, pushed over a WebSocket, IPC and a wallet's provider. Only what surrounds it differs:
// the node is the one of the harness, the vault is the fixture, and what the program logs is
// kept for the test to read.

// --- the page ---------------------------------------------------------------------------------

const Vault = Abi.parse([
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const { Deposit, Transfer } = Vault.ev;

const program = (vault: Address.Address) =>
  Effect.gen(function* () {
    // From the past: the deposits of the last thousand blocks, in one array.
    const head = yield* Call.blockNumber;
    const past = yield* Ev.logs(Deposit, { address: vault, fromBlock: head - 1000n });
    yield* Effect.log(`${past.length} deposits since block ${head - 1000n}`);

    // From a receipt: what the transaction of the last one did, in one pass over its logs.
    const last = past.at(-1);
    if (last !== undefined) {
      const receipt = yield* Tx.wait(last.log.transactionHash);
      for (const event of Ev.decode([Deposit, Transfer], receipt.logs)) {
        if (event._tag === "Deposit") yield* Effect.log(`deposit of ${event.assets}`);
        else yield* Effect.log(`transfer of ${event.value} to ${event.to}`);
      }
    }

    // Live: each new deposit, until the program is stopped.
    yield* Ev.watch(Deposit, { address: vault }).pipe(
      Stream.runForEach((deposit) => Effect.log(`${deposit.owner} deposited ${deposit.assets}`)),
    );
  });

// "From the past"
// The deposits of one owner, or of several: a list is "one of these".
const theirs = (vault: Address.Address, owners: ReadonlyArray<Address.Address>, since: bigint) =>
  Ev.logs(Deposit, { address: vault, args: { owner: owners }, fromBlock: since });

// "From a receipt"
const Depositing = Abi.parse([
  "function deposit(uint256 assets, address receiver) returns (uint256 shares)",
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
]);

const sharesFor = (vault: Address.Address, assets: bigint, me: Address.Address) =>
  Effect.gen(function* () {
    const receipt = yield* Tx.send(Depositing.at(vault).deposit(assets, me));
    const [deposit] = Ev.decode(Depositing.ev.Deposit, receipt.logs);
    return deposit?.shares; // what the vault gave for the assets
  });

// --- what surrounds it ------------------------------------------------------------------------

/** What a program logs, kept in order. */
const logged = () => {
  const lines: Array<string> = [];
  const logger = Logger.make<unknown, void>(({ message }) => {
    lines.push(Array.isArray(message) ? message.join(" ") : String(message));
  });
  return { lines, provide: Effect.provide(Logger.layer([logger])) };
};

/** A vault a thousand blocks into its chain, with two deposits of the first account. */
const deposited = Effect.gen(function* () {
  const [alice] = (yield* Eth.accounts()) as [Address.Address];
  const token = Token.at(yield* deploy(TokenCode));
  const vault = yield* deploy(VaultCode, token.name().to!, 10n ** 18n);
  yield* sendNow(alice, token.mint(alice, 10n ** 18n));
  yield* sendNow(alice, token.approve(vault, 10n ** 18n));
  yield* Chain.mine(1000);
  const deposit = (assets: bigint) =>
    sendNow(alice, VaultFixture.fn.deposit.at(vault)(assets, alice));
  yield* deposit(30n);
  yield* deposit(12n);
  return { alice, vault, deposit };
});

everyTransport("guides/events", (it) => {
  it.effect("the deposits of a vault: from the past, from a receipt, then live", () =>
    Effect.gen(function* () {
      const { alice, vault, deposit } = yield* deposited;
      const head = yield* Eth.blockNumber();
      const { lines, provide } = logged();
      yield* Effect.forkScoped(program(vault).pipe(provide));

      // The past, then the three events of the last deposit, in the order of its logs.
      yield* eventually(() => lines.length >= 4);
      assert.deepStrictEqual(lines.slice(0, 4), [
        `2 deposits since block ${head - 1000n}`,
        `transfer of 12 to ${vault}`,
        `transfer of 12 to ${alice}`,
        "deposit of 12",
      ]);

      // Live. Nothing says when the node took the subscription: deposits are made until one
      // is seen, and none made before the watch began is given.
      yield* Effect.repeat(deposit(1n), { until: () => lines.length > 4 });
      assert.strictEqual(lines[4], `${alice} deposited 1`);
    }).pipe(quickly),
  );
});

anvil("guides/events: the smaller examples", (it) => {
  it.effect("under the hood: three requests come before the stream", () =>
    Effect.gen(function* () {
      const { vault } = yield* deposited;
      const requests = Counting.make();
      yield* Effect.forkScoped(program(vault).pipe(logged().provide, requests.provide));
      // the stream has begun once its filter is made
      yield* eventually(() => requests.count("eth_newFilter") === 1);
      const methods = requests.requests.map((request) => request.method);
      // The transaction of the last deposit is in a block: its receipt, and no head. What
      // comes after is the stream's.
      assert.deepStrictEqual(methods.slice(0, 3), [
        "eth_blockNumber",
        "eth_getLogs",
        "eth_getTransactionReceipt",
      ]);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 1);
    }),
  );

  it.effect("past deposits matched on an indexed field, with a list of values", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* deposited;
      const [, bob] = yield* Eth.accounts();
      assert.lengthOf(yield* theirs(vault, [alice, bob!], 0n), 2);
      assert.lengthOf(yield* theirs(vault, [bob!], 0n), 0);
      // a list of no value matches nothing, and the node is not asked
      assert.lengthOf(yield* theirs(vault, [], 0n), 0);
    }),
  );

  it.effect("the shares of a deposit you just sent, from its receipt", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* deposited;
      assert.strictEqual(yield* sharesFor(vault, 7n, alice), 7n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
