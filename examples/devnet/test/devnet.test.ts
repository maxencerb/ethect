import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { assert, describe, it, layer } from "@effect/vitest";
import { Deferred, Effect, Stream, SubscriptionRef } from "effect";
import { Call, Erc20, Erc4626 } from "@ethect/core";
import { TestSigner } from "@ethect/core/testing";
import { generate, hasForge, written } from "../../../packages/core/scripts/bytecode.ts";
import { projects } from "../scripts/bytecode.ts";
import { Addresses, Devnet } from "../src/index.ts";
import * as Wallets from "../src/wallets.ts";

layer(Devnet.layer(), { excludeTestServices: true })("the devnet", (it) => {
  it.effect("has the contracts of mainnet, and users with dollars", () =>
    Effect.gen(function* () {
      const [alice] = TestSigner.accounts;
      const { symbol, name, assets, share, usdc, usdt } = yield* Call.all({
        symbol: Erc20(Addresses.WETH).symbol(),
        name: Erc4626(Addresses.STEAKHOUSE_USDC).name(),
        assets: Erc4626(Addresses.STEAKHOUSE_USDC).totalAssets(),
        share: Erc4626(Addresses.STEAKHOUSE_USDC).convertToAssets(10n ** 18n),
        usdc: Erc20(Addresses.USDC).balanceOf(alice),
        usdt: Erc20(Addresses.USDT).balanceOf(alice),
      });
      assert.strictEqual(symbol, "WETH");
      assert.strictEqual(name, "Steakhouse USDC");
      assert.strictEqual(assets, 52_000_000n * Devnet.DOLLAR);
      assert.strictEqual(share, Devnet.DOLLAR);
      assert.deepStrictEqual([usdc, usdt], [Devnet.DEAL, Devnet.DEAL]);
    }),
  );

  it.effect("puts a wallet on its next account, then back on the first", () =>
    Effect.gen(function* () {
      const [, bob, , dave] = TestSigner.accounts;
      const made = yield* Wallets.make();
      const url = yield* Wallets.serve(made);
      const account = Effect.map(made.wallets.plain.memory, ({ accounts }) => accounts[0]);
      const next = Effect.promise(() => fetch(`${url}/plain/next`, { method: "POST" }));
      assert.strictEqual(yield* account, bob);
      yield* next;
      assert.strictEqual(yield* account, dave);
      yield* next;
      assert.strictEqual(yield* account, bob);
    }),
  );

  it.effect("has its wallets go to a chain beside it", () =>
    Effect.gen(function* () {
      const { wallets, windows } = yield* Wallets.make({ beside: 31_338 });
      yield* Stream.runForEach(
        SubscriptionRef.changes(windows),
        Effect.forEach(({ answer }) => Deferred.succeed(answer, true)),
      ).pipe(Effect.forkScoped);
      const ask = (method: string, ...params: ReadonlyArray<unknown>) =>
        Effect.promise(() => wallets.plain.provider.request({ method, params }));
      yield* ask("eth_requestAccounts");
      yield* ask("wallet_switchEthereumChain", { chainId: "0x7a6a" });
      assert.strictEqual(yield* ask("eth_chainId"), "0x7a6a");
      assert.strictEqual(yield* ask("eth_blockNumber"), "0x0"); // the devnet has many blocks
    }),
  );
});

// Without Foundry the constants are taken as they are: they are checked in for that.
describe.skipIf(!hasForge() && !process.env["CI"])("bytecode", () => {
  for (const project of projects) {
    const name = basename(project.root);
    it(`what ${name} has is what its sources compile to`, { timeout: 120_000 }, () => {
      const modules = generate(project);
      for (const { path, content } of modules) {
        assert.strictEqual(readFileSync(join(project.root, path), "utf8"), content, path);
      }
      assert.deepStrictEqual(written(project), modules.map(({ path }) => path).toSorted());
    });
  }
});
