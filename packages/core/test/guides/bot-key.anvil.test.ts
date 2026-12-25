import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { afterEach, vi } from "vite-plus/test";
import { Abi, type Address, Delegation, Hash, Hex, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import { delegateOf } from "../delegation/kit.ts";
import * as BotCode from "../fixtures/contracts/BotAccount.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { environment } from "../harness/page.ts";
import { alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { money, owner, page, running, type Sent, USDC } from "./ownAccount.ts";

// `guides/bot-key`: every file the page shows is run as the page has it, beside the `app.ts` of
// `guides/your-own-account` with the one line that its reader changes there.

const PAGE = "guides/bot-key";
const OWN = "guides/your-own-account";

const as = (account: typeof alice) => Effect.provide(Signer.privateKey(keyOf(account)));

/** The contract with a second key, and the signer of its owner. */
const withBot = Effect.gen(function* () {
  const Mine = Delegation.erc7821(yield* deploy(BotCode));
  return { Mine, Owner: running(Mine) };
});

/** The contract of the page. */
const Limits = Abi.parse([
  "function limit(address key, address token, uint256 amount)",
  "function perDay(address key, address token) view returns (uint256)",
  "function spend(address token, address to, uint256 amount)",
  "error OnlyTheAccount()",
  "error OverTheLimit(uint256 left)",
]);

anvil("guides/bot-key: the programs one runs", (it) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.effect("an account that ran another contract, a limit, and a bot that reaches it", () =>
    Effect.gen(function* () {
      yield* money;
      yield* environment({ PRIVATE_KEY: alice.hex, BOT_KEY: bob.hex });
      const printed: Array<unknown> = [];
      vi.spyOn(console, "log").mockImplementation((line) => void printed.push(line));
      // as on a copy of Ethereum, where the first key of anvil runs a contract of somebody
      yield* Anvil.setCode(simple7702.address, simple7702.code);
      yield* Delegation.set(simple7702.address).pipe(as(alice));
      const run = (...names: ReadonlyArray<string>) =>
        page(PAGE, [`${OWN}/app.ts`, ...names], (code) =>
          code.replace(
            "../out/MyAccount.sol/MyAccount.json",
            "../out/BotAccount.sol/BotAccount.json",
          ),
        );

      yield* run(`${OWN}/deploy.ts`);
      yield* run("move.ts");
      assert.strictEqual(yield* delegateOf(owner), printed[0]);
      yield* run("bot.ts", "try-bot.ts");
      assert.deepStrictEqual(printed.slice(1), [
        ["Paid", "Paid", "Not sent: 2000000 left for today"],
      ]);
      assert.strictEqual(yield* Token(USDC).balanceOf(carol.address), 10_000_000n);
    }).pipe(quickly),
  );
});

interface Bot {
  readonly allow: (
    bot: Address.Address,
    token: Address.Address,
    perDay: bigint,
  ) => Sent<ReadonlyArray<Tx.Receipt>>;
  readonly pay: (
    owner: Address.Address,
    token: Address.Address,
    to: Address.Address,
  ) => Sent<string>;
}

anvil("guides/bot-key: the key of the bot", (it) => {
  const [bot, shop] = [bob.address, carol.address];

  it.effect("spends its limit each day, and nothing once the owner stopped", () =>
    Effect.gen(function* () {
      yield* money;
      const { Mine, Owner } = yield* withBot;
      const { allow, pay } = yield* page<Bot>(PAGE, ["bot.ts"]);
      const before = yield* Eth.getBalance(bot, "latest");
      const [receipt] = yield* allow(bot, USDC, 12_000_000n).pipe(Effect.provide(Owner));
      assert.strictEqual(receipt!.type, "eip7702");
      assert.strictEqual((yield* Eth.getBalance(bot, "latest")) - before, 10n ** 16n);

      // 5 USDC each time
      const paying = pay(owner, USDC, shop).pipe(as(bob));
      assert.strictEqual(yield* paying, "Paid");
      assert.strictEqual(yield* paying, "Paid");
      const nonce = yield* Eth.getTransactionCount(bot, "latest");
      assert.strictEqual(yield* paying, "Not sent: 2000000 left for today");
      assert.strictEqual(yield* Eth.getTransactionCount(bot, "latest"), nonce);
      const spend = (amount: bigint) => Tx.send(Limits(owner).spend(USDC, shop, amount));
      yield* spend(2_000_000n).pipe(as(bob));
      const full = yield* Effect.flip(spend(1n)).pipe(as(bob));
      assert.propertyVal((full as Tx.Reverted).reason, "_tag", "OverTheLimit");
      yield* Anvil.increaseTime(86_400);
      yield* Anvil.mine();
      assert.strictEqual(yield* paying, "Paid");
      assert.strictEqual(yield* Token(USDC).balanceOf(shop), 17_000_000n);

      // a key without a limit moves nothing, not even nothing, and gives itself no limit
      for (const attempt of [
        Limits(owner).spend(USDC, shop, 1n),
        Limits(owner).spend(USDC, shop, 0n),
        Limits(owner).limit(shop, USDC, 1n),
      ]) {
        const stranger = yield* Effect.flip(Tx.send(attempt)).pipe(as(carol));
        assert.strictEqual(stranger._tag, "TxReverted");
      }
      // nor does the bot raise its own
      const raise = Tx.send(Limits(owner).limit(bot, USDC, 10n ** 12n));
      assert.strictEqual((yield* Effect.flip(raise).pipe(as(bob)))._tag, "TxReverted");

      // under another contract, which takes any call and does nothing
      yield* Anvil.setCode(simple7702.address, simple7702.code);
      yield* Delegation.set(simple7702.address).pipe(Effect.provide(Owner));
      assert.strictEqual(yield* paying, "Not paid");
      yield* Delegation.revoke.pipe(Effect.provide(Owner));
      assert.instanceOf(yield* Effect.flip(paying), Tx.NoContract);

      // what the contract stored is still there the day the account runs it again
      yield* Delegation.set(Mine.address).pipe(Effect.provide(Owner));
      assert.strictEqual(yield* Limits(owner).perDay(bot, USDC), 12_000_000n);
      yield* Tx.send(Limits(owner).limit(bot, USDC, 0n)).pipe(Effect.provide(Owner));
      assert.strictEqual(yield* paying, "Not sent: 0 left for today");
    }).pipe(quickly),
  );

  it.effect("keeps its limits where no other contract writes", () =>
    Effect.gen(function* () {
      yield* money;
      const { Owner } = yield* withBot;
      yield* Tx.send(Limits(owner).limit(bot, USDC, 7n)).pipe(Effect.provide(Owner));
      // `perDay[bot][USDC]`, under the slot that `cast index-erc7201 my-app.BotAccount` gives
      const root = "0xe4a133299be63ee2ba186442b5f595b53ba9c4cc9105b812ace2c82e646a8f00";
      const under = (key: Address.Address, slot: Hex.Hex) =>
        Hash.keccak256Hex(Hex.concat([Hex.padStart(key, 32), slot]));
      const slot = yield* under(USDC, yield* under(bot, root));
      assert.strictEqual(BigInt(yield* Eth.getStorageAt(owner, slot)), 7n);
    }).pipe(quickly),
  );
});
