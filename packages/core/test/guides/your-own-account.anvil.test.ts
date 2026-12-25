import { readFile } from "node:fs/promises";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { afterEach, vi } from "vite-plus/test";
import type { Bundler, Paymaster } from "../../src/erc4337.ts";
import { EntryPoint } from "../../src/erc4337.ts";
import {
  Abi,
  type Address,
  Call,
  Delegation,
  Deploy,
  Ev,
  Hash,
  Signature,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestBundler } from "../../src/testing.ts";
import { InsufficientBalance, Nft, Probe, Token } from "../contract/definitions.ts";
import { delegateOf } from "../delegation/kit.ts";
import { usual } from "../erc4337/delegated.ts";
import { between } from "../erc4337/kit.ts";
import { charging } from "../erc4337/sponsor.ts";
import * as BotCode from "../fixtures/contracts/BotAccount.ts";
import * as GaslessCode from "../fixtures/contracts/GaslessAccount.ts";
import * as MyCode from "../fixtures/contracts/MyAccount.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import * as PlainCode from "../fixtures/contracts/PlainAccount.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TestTokenCode from "../fixtures/contracts/TestToken.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { filesOf, programs } from "../harness/page.ts";
import { Alice, alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// `guides/your-own-account`: every file the page shows is run as the page has it, on a node where
// the contracts are deployed. The addresses it names are those of the fixtures, which are the
// contracts of the page.

const PAGE = "guides/your-own-account";
const artifacts = {
  MyAccount: MyCode.creation,
  BotAccount: BotCode.creation,
  GaslessAccount: GaslessCode.creation,
  PlainAccount: PlainCode.creation,
  TestToken: TestTokenCode.creation,
};

/** Files of the page. The node of the test stands for mainnet. */
const page = <Exports>(...names: ReadonlyArray<string>) =>
  programs<Exports>(
    PAGE,
    names,
    `export { anvil, anvil as mainnet } from "../../../src/chains.ts";`,
    artifacts,
  );

type Sent<A> = Effect.Effect<A, unknown, Signer.Sender | Signer.Signer | Transport.Transport>;

interface Own {
  readonly Mine: Delegation.Delegate;
  readonly deployment: Deploy.Deterministic<unknown>;
}
interface Bot extends Own {
  readonly BotAccount: (at: Address.Address) => {
    readonly limit: (key: Address.Address, token: Address.Address, perDay: bigint) => Call.Call;
    readonly left: (key: Address.Address, token: Address.Address) => Effect.Effect<bigint, unknown>;
  };
}

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
const VAULT = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb" as Address.Address;

/** A token where the page has USDC, a thousand of it for the owner, and a vault over it. */
const money = Effect.gen(function* () {
  yield* Anvil.setCode(USDC, yield* Eth.getCode(yield* deploy(TokenCode)));
  yield* Anvil.setCode(VAULT, yield* Eth.getCode(yield* deploy(VaultCode, USDC, 10n ** 12n)));
  yield* sendNow(alice.address, { to: USDC, data: Token.mint(alice.address, 1_000_000_000n) });
});

/** The signer of the page, over the key of anvil's first account. */
const running = (delegate: Delegation.Delegate) => Alice.pipe(Delegation.batching(delegate));

/** The contract of a page, deployed as the page does, and the signer of its owner. */
const owned = <Module extends Own>(...names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const module = yield* page<Module>(...names);
    yield* Tx.send(module.deployment).pipe(Effect.provide(Alice));
    return { ...module, Owner: running(module.Mine) };
  });

const owner = alice.address;
const as = (account: typeof alice) => Effect.provide(Signer.privateKey(keyOf(account)));

// The test of the page is a test file: it gives its suites to this one.
await Effect.runPromise(Effect.scoped(page("bot-account.ts", "account.test.ts")));

describe("the contracts of guides/your-own-account", () => {
  const words = (source: string) => source.replaceAll(/\s+/g, "");
  it.effect.each([
    "MyAccount",
    "BotAccount",
    "PlainAccount",
    "GaslessAccount",
    "TestToken",
  ] as const)("%s is the one that is deployed here", (name) =>
    Effect.promise(async () => {
      const shown = (await filesOf(PAGE)).get(`${name}.sol`);
      const source = new URL(`../../contracts/test/${name}.sol`, import.meta.url);
      assert.strictEqual(words(shown!), words(await readFile(source, "utf8")));
    }),
  );
});

anvil("guides/your-own-account: the programs one runs", (it) => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.effect("deploy.ts, then deposit.ts twice", () =>
    Effect.gen(function* () {
      yield* money;
      vi.stubEnv("RPC_URL", (yield* AnvilNode.AnvilNode).httpUrl);
      vi.stubEnv("PRIVATE_KEY", alice.hex);
      const printed: Array<string> = [];
      vi.spyOn(console, "log").mockImplementation((line) => void printed.push(line));
      const run = (...names: ReadonlyArray<string>) =>
        page<Own>("my-account.ts", "script.ts", ...names);

      const { Mine } = yield* run("deploy.ts");
      assert.deepStrictEqual(printed, [Mine.address]);
      const nonce = yield* Eth.getTransactionCount(owner, "latest");
      yield* run("deploy.ts");
      assert.deepStrictEqual(printed, [Mine.address, Mine.address]);
      assert.strictEqual(yield* Eth.getTransactionCount(owner, "latest"), nonce);

      // the first batch delegates, and the second carries nothing
      yield* run("deposit.ts");
      yield* run("deposit.ts");
      const sent = yield* Effect.forEach(printed.slice(2), (hash) =>
        Eth.getTransactionReceipt(hash as Hash.Hash),
      );
      assert.deepStrictEqual(
        sent.map((receipt) => [receipt?.status, receipt?.type]),
        [
          ["success", "eip7702"],
          ["success", "eip1559"],
        ],
      );
      assert.strictEqual(yield* delegateOf(owner), Mine.address);
      assert.strictEqual(yield* Token(VAULT).balanceOf(owner), 200_000_000n);
    }).pipe(quickly),
  );
});

anvil("guides/your-own-account: a second key", (it) => {
  const files = ["bot-account.ts", "allow.ts", "bot.ts", "move.ts"];
  interface Files extends Bot {
    readonly allow: (bot: Address.Address) => Sent<ReadonlyArray<Tx.Receipt>>;
    readonly pay: (owner: Address.Address, to: Address.Address, amount: bigint) => Sent<string>;
    readonly move: (
      bot: Address.Address,
      usdc: Address.Address,
    ) => Effect.Effect<
      Tx.Receipt,
      unknown,
      Signer.Signer | Signer.Sender | Signer.Authorizer | Transport.Transport
    >;
  }
  const [bot, shop] = [bob.address, carol.address];

  it.effect("spends its limit each day, and nothing once the owner stopped", () =>
    Effect.gen(function* () {
      yield* money;
      const { allow, pay, Owner, BotAccount } = yield* owned<Files>(...files);
      const before = yield* Eth.getBalance(bot, "latest");
      const receipts = yield* allow(bot).pipe(Effect.provide(Owner));
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip7702"],
      );
      assert.strictEqual((yield* Eth.getBalance(bot, "latest")) - before, 10n ** 16n);

      const spend = (amount: bigint) => pay(owner, shop, amount).pipe(as(bob));
      assert.strictEqual(yield* spend(60_000_000n), "Paid");
      const nonce = yield* Eth.getTransactionCount(bot, "latest");
      assert.strictEqual(yield* spend(41_000_000n), "Not sent: 40000000 left for today");
      assert.strictEqual(yield* Eth.getTransactionCount(bot, "latest"), nonce);
      assert.strictEqual(yield* spend(40_000_000n), "Paid");
      assert.strictEqual(yield* spend(1n), "Not sent: 0 left for today");
      yield* Anvil.increaseTime(86_400);
      yield* Anvil.mine();
      assert.strictEqual(yield* spend(100_000_000n), "Paid");
      assert.strictEqual(yield* Token(USDC).balanceOf(shop), 200_000_000n);

      // a key without a limit
      const stranger = yield* Effect.flip(pay(owner, shop, 1n).pipe(as(carol)));
      assert.instanceOf(stranger, Tx.Reverted);
      assert.propertyVal(stranger.reason, "_tag", "NoLimit");

      // under another contract, which takes any call and does nothing
      yield* Anvil.setCode(simple7702.address, simple7702.code);
      yield* Delegation.set(simple7702.address).pipe(Effect.provide(Owner));
      assert.strictEqual(yield* spend(1n), "Not paid");
      const none = Tx.send(BotAccount(owner).limit(bot, USDC, 0n)).pipe(Effect.provide(Owner));
      assert.strictEqual((yield* Effect.flip(none))._tag, "TxUnsupported");

      yield* Delegation.revoke.pipe(Effect.provide(Owner));
      assert.instanceOf(yield* Effect.flip(spend(1n)), Tx.NoContract);
      // what the contract stored is still there the day the account runs it again
      yield* Delegation.set((yield* page<Own>("bot-account.ts")).Mine.address).pipe(
        Effect.provide(Owner),
      );
      yield* Anvil.increaseTime(86_400);
      yield* Anvil.mine();
      assert.strictEqual(yield* BotAccount(owner).left(bot, USDC), 100_000_000n);
      yield* none;
      assert.strictEqual(yield* BotAccount(owner).left(bot, USDC), 0n);
    }).pipe(quickly),
  );

  it.effect("an account that ran another version moves to this one when it is told to", () =>
    Effect.gen(function* () {
      yield* money;
      const old = yield* owned<Own>("my-account.ts");
      yield* Tx.send([{ to: shop, value: 1n }, { to: shop }]).pipe(Effect.provide(old.Owner));
      assert.strictEqual(yield* delegateOf(owner), old.Mine.address);

      // not before the new version is on the chain
      const { move, Mine } = yield* page<Files>(...files);
      const early = yield* Effect.flip(move(bot, USDC)).pipe(Effect.provide(running(Mine)));
      assert.instanceOf(early, Tx.NoContract);
      assert.strictEqual(yield* delegateOf(owner), old.Mine.address);

      const { allow, Owner, BotAccount } = yield* owned<Files>(...files);
      const left = BotAccount(owner).left(bot, USDC);
      yield* Effect.gen(function* () {
        const refused = yield* Effect.flip(allow(bot));
        assert.propertyVal(refused, "_tag", "TxUnsupported");
        yield* allow(bot).pipe(Tx.delegate(Mine.address));
        assert.strictEqual(yield* delegateOf(owner), Mine.address);
        assert.strictEqual(yield* left, 100_000_000n);
        yield* move(bot, USDC);
        assert.strictEqual(yield* left, 50_000_000n);
      }).pipe(Effect.provide(Owner));
    }).pipe(quickly),
  );

  it.effect("a call that reverts takes the others back, and says why", () =>
    Effect.gen(function* () {
      yield* money;
      const { Owner } = yield* owned<Files>(...files);
      const calls = [Token(USDC).transfer(shop, 1n), Token(USDC).transfer(shop, 2_000_000_000n)];
      const error = yield* Effect.flip(Tx.send(calls, { batch: "atomic" })).pipe(
        Effect.provide(Owner),
      );
      assert(error._tag === "TxReverted");
      assert.instanceOf(error.reason, InsufficientBalance);
      // the contract gives the error of the call, and not its place
      assert.strictEqual(error.call, undefined);
      assert.strictEqual(yield* Token(USDC).balanceOf(shop), 0n);
    }).pipe(quickly),
  );
});

anvil("guides/your-own-account: what each feature asks of the contract", (it) => {
  const hash = Hash.keccak256Utf8("an order");
  const Asked = Abi.parse([
    "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
  ]);
  const Safely = Abi.parse(["function safeTransferFrom(address from, address to, uint256 id)"]);

  /**
   * What reaches the account: ether, an ERC-721, and what it answers a contract that asks whether it
   * takes an ERC-721, an ERC-1155, and several of them.
   */
  const received = Effect.gen(function* () {
    const nft = yield* deploy(NftCode);
    const from = bob.address;
    yield* sendNow(from, { to: nft, data: Nft.mint(from, 7n) });
    const gifts = [{ to: owner, value: 1n }, Safely(nft).safeTransferFrom(from, owner, 7n)];
    const came = yield* Effect.forEach(gifts, (gift) =>
      Tx.send(gift).pipe(
        Effect.map(({ status }) => status),
        Effect.catchTag("TxReverted", () => Effect.succeed("reverted" as const)),
      ),
    ).pipe(as(bob));
    const asks = Probe(yield* deploy(ProbeCode)).hook();
    const { results } = yield* Tx.simulate([asks], { from: owner });
    return [...came, results[0]];
  });

  const takesAll = (does: boolean) => ({ erc721: does, erc1155: does, erc1155Batch: does });

  it.effect("MyAccount receives what a key receives, and answers for its signature", () =>
    Effect.gen(function* () {
      const { Mine } = yield* owned<Own>("my-account.ts");
      yield* Delegation.set(Mine.address).pipe(Effect.provide(Alice));
      assert.deepStrictEqual(yield* received, ["success", "success", takesAll(true)]);

      const signed = (account: typeof alice) =>
        Effect.promise(() => account.viem.sign({ hash })) as Effect.Effect<`0x${string}`>;
      const answers = yield* Effect.forEach([alice, bob], (account) =>
        Effect.flatMap(signed(account), Asked(owner).isValidSignature.bind(undefined, hash)),
      );
      assert.deepStrictEqual(answers, ["0x1626ba7e", "0xffffffff"]);
      const signature = yield* Signer.signMessage("hello").pipe(Effect.provide(Alice));
      assert.isTrue(
        yield* Signature.verifyMessage({ address: owner, message: "hello", signature }),
      );
    }).pipe(quickly),
  );

  it.effect("a contract without them receives nothing, and answers nothing", () =>
    Effect.gen(function* () {
      // PlainAccount has a `receive`, and Probe has none
      yield* Delegation.set(yield* deploy(PlainCode)).pipe(Effect.provide(Alice));
      assert.deepStrictEqual(yield* received, ["success", "reverted", takesAll(false)]);
      yield* Effect.flip(Asked(owner).isValidSignature(hash, "0x"));
      yield* Delegation.set(yield* deploy(ProbeCode)).pipe(Effect.provide(Alice));
      assert.deepStrictEqual(yield* received, ["reverted", "reverted", takesAll(false)]);
    }).pipe(quickly),
  );

  it.effect("a batch function of its own, that says which call failed", () =>
    Effect.gen(function* () {
      yield* money;
      const { Mine, Owner } = yield* owned<Own>("plain-account.ts");
      const give = (amount: bigint) =>
        Tx.send(
          [Token(USDC).transfer(bob.address, 1n), Token(USDC).transfer(bob.address, amount)],
          { batch: "atomic" },
        ).pipe(Effect.provide(Owner));
      const [receipt] = yield* give(2n);
      assert.lengthOf(Ev.decode(Token.Transfer, receipt!.logs), 2);
      assert.strictEqual(yield* delegateOf(owner), Mine.address);
      const error = yield* Effect.flip(give(2_000_000_000n));
      assert(error._tag === "TxReverted");
      assert.instanceOf(error.reason, InsufficientBalance);
      assert.strictEqual(error.call, 1);
      // and it does nothing for a stranger
      const theft = yield* Mine.encode([
        {
          to: USDC,
          value: 0n,
          data: (yield* Call.encode(Token(USDC).transfer(bob.address, 5n))).data,
        },
      ]);
      const refused = yield* Effect.flip(Tx.send({ to: owner, data: theft })).pipe(as(bob));
      assert.strictEqual(refused._tag, "TxReverted");
    }).pipe(quickly),
  );
});

anvil("guides/your-own-account: gas paid by someone else", (it) => {
  interface Files extends Own {
    readonly Gasless: Layer.Layer<
      Signer.Signer | Signer.Sender,
      Signer.Error,
      | Signer.Signer
      | Signer.Authorizer
      | Bundler.Bundler
      | Paymaster.Paymaster
      | Transport.Transport
    >;
  }

  it.effect("the same programs, by an account that has no ether", () =>
    Effect.gen(function* () {
      yield* money;
      const { address } = yield* TestBundler.deployEntryPoint("0.9", initCode("0.9"));
      const { entryPoint } = usual["0.9"];
      yield* Anvil.setCode(entryPoint.address, yield* Eth.getCode(address));
      const { Gasless, deployment, Mine } = yield* page<Files>("gasless-account.ts", "gasless.ts");
      yield* Tx.send(deployment).pipe(as(carol));
      const { paymaster, layer } = yield* charging(entryPoint, USDC);
      yield* sendNow(owner, { to: USDC, data: Token.approve(paymaster, 10n) });
      yield* Anvil.setBalance(owner, 0n);
      const App = Gasless.pipe(Layer.provide([Alice, layer]));

      const { BotAccount, allow, pay } = yield* page<
        Bot & {
          readonly allow: (bot: Address.Address) => Sent<unknown>;
          readonly pay: (...args: ReadonlyArray<unknown>) => Sent<string>;
        }
      >("bot-account.ts", "allow.ts", "bot.ts");
      const operations: Array<boolean> = [];
      const recorded = between((request) => (method, params) => {
        if (method === "eth_sendUserOperation") {
          const [operation] = params as readonly [{ readonly eip7702Auth?: unknown }];
          operations.push(operation.eip7702Auth !== undefined);
        }
        return request(method, params);
      });
      yield* Effect.gen(function* () {
        const without = Tx.send([
          BotAccount(owner).limit(bob.address, USDC, 100_000_000n),
          Token(USDC).transfer(carol.address, 3n),
        ]);
        yield* without;
        yield* without;
        assert.strictEqual(yield* Eth.getBalance(owner, "latest"), 0n);
        // the program of the page gives ether to the bot, which the account has not
        assert.instanceOf(yield* Effect.flip(allow(bob.address)), Tx.Reverted);
        yield* Anvil.setBalance(owner, 10n ** 16n);
        yield* allow(bob.address);
        assert.strictEqual(yield* Eth.getBalance(owner, "latest"), 0n);
      }).pipe(Effect.provide(App), recorded, Effect.provide(TestBundler.layer()));
      assert.deepStrictEqual(operations, [true, false, false]);
      assert.strictEqual(yield* delegateOf(owner), Mine.address);
      assert.strictEqual(yield* Token(USDC).balanceOf(carol.address), 6n);
      assert.strictEqual(yield* pay(owner, carol.address, 5_000_000n).pipe(as(bob)), "Paid");

      // its key still sends for itself, and stops
      yield* Anvil.setBalance(owner, 10n ** 18n);
      yield* Delegation.revoke.pipe(Effect.provide(Alice));
      assert.isTrue(Option.isNone(yield* Delegation.get(owner)));
    }).pipe(quickly),
  );

  it.effect("the version without `validateUserOp` is refused, and nothing is sent", () =>
    Effect.gen(function* () {
      yield* money;
      const { address } = yield* TestBundler.deployEntryPoint("0.9", initCode("0.9"));
      yield* Anvil.setCode(EntryPoint.v09.address, yield* Eth.getCode(address));
      const { SmartAccount } = yield* Effect.promise(() => import("../../src/erc4337.ts"));
      const { Mine } = yield* owned<Own>("my-account.ts");
      const App = SmartAccount.signer(
        SmartAccount.eip7702(Mine, { entryPoint: EntryPoint.v09 }),
      ).pipe(Layer.provide([Alice, TestBundler.layer()]));
      const error = yield* Effect.flip(Tx.send(Token(USDC).transfer(bob.address, 1n))).pipe(
        Effect.provide(App),
      );
      assert.strictEqual(error._tag, "SignerError");
      assert.strictEqual(yield* delegateOf(owner), undefined);
    }).pipe(quickly),
  );
});
