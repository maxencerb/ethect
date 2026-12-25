import { readFile } from "node:fs/promises";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Context, Effect, Layer, Option } from "effect";
import { afterEach, vi } from "vite-plus/test";
import { Bundler, EntryPoint, SmartAccount } from "../../src/erc4337.ts";
import {
  Abi,
  type Address,
  Call,
  Delegation,
  Deploy,
  Ev,
  Hash,
  Hex,
  Signature,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestBundler, TestPaymaster } from "../../src/testing.ts";
import { InsufficientBalance, Nft, Probe, Token } from "../contract/definitions.ts";
import { delegateOf } from "../delegation/kit.ts";
import * as BotCode from "../fixtures/contracts/BotAccount.ts";
import * as MyCode from "../fixtures/contracts/MyAccount.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import * as PlainCode from "../fixtures/contracts/PlainAccount.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { environment, filesOf, programs } from "../harness/page.ts";
import { Alice, alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

// `guides/your-own-account`: every file the page shows is run as the page has it, on a node where
// the contracts are deployed. The addresses it names are those of the fixtures, which are the
// contracts of the page.

const PAGE = "guides/your-own-account";

/** Where the contract of the page is, compiled as the fixtures are: what `deploy.ts` prints. */
const MINE = "0x15b59e9720d1e387b0997abbf64d186df74f88a9" as Address.Address;

/** Files of the page, once its reader wrote where the contract is. The node of the test stands for mainnet. */
const page = <Exports>(
  names: ReadonlyArray<string>,
  edit: (code: string) => string = (code) => code,
) =>
  programs<Exports>(
    PAGE,
    names,
    `export { anvil, anvil as mainnet } from "../../../src/chains.ts";`,
    { MyAccount: MyCode.creation },
    (code) =>
      edit(
        code.replace(
          `Delegation.erc7821(Address.makeUnsafe("0x…"))`,
          `Delegation.erc7821(Address.makeUnsafe("${MINE}"))`,
        ),
      ),
  );

type Sent<A> = Effect.Effect<A, unknown, Signer.Sender | Signer.Signer | Transport.Transport>;

interface Own {
  readonly Mine: Delegation.Delegate;
  readonly deployment: Deploy.Deterministic<unknown>;
}

/** The contract of the bot, which the page deploys as the other one. */
const Limits = Abi.parse([
  "function limit(address key, address token, uint256 amount)",
  "function perDay(address key, address token) view returns (uint256)",
  "function spend(address token, address to, uint256 amount)",
  "error OnlyTheAccount()",
  "error OverTheLimit(uint256 left)",
]);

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

/** The contract of the page, deployed as the page does, and the signer of its owner. */
const owned = Effect.gen(function* () {
  const module = yield* page<Own>(["contract.ts", "my-account.ts"]);
  yield* Tx.send(module.deployment).pipe(Effect.provide(Alice));
  return { ...module, Owner: running(module.Mine) };
});

/** The same for the contract with a second key. */
const withBot = Effect.gen(function* () {
  const Mine = Delegation.erc7821(yield* deploy(BotCode));
  return { Mine, Owner: running(Mine) };
});

const owner = alice.address;
const as = (account: typeof alice) => Effect.provide(Signer.privateKey(keyOf(account)));

// The test of the page is a test file: it gives its suite to this one.
await Effect.runPromise(Effect.scoped(page(["contract.ts", "my-account.ts", "account.test.ts"])));

describe("the contracts of the pages", () => {
  const words = (source: string) => source.replaceAll(/\s+/g, "");
  it.effect.each([
    ["MyAccount", PAGE],
    ["BotAccount", PAGE],
    ["PlainAccount", "reference/delegation/batching"],
  ] as const)("%s is the one that is deployed here", ([name, where]) =>
    Effect.promise(async () => {
      const shown = (await filesOf(where)).get(`${name}.sol`);
      const source = new URL(`../../contracts/test/${name}.sol`, import.meta.url);
      assert.strictEqual(words(shown!), words(await readFile(source, "utf8")));
    }),
  );
});

anvil("guides/your-own-account: the programs one runs", (it) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.effect("a new key: its money, the contract, a batch twice, another contract, a bot", () =>
    Effect.gen(function* () {
      yield* money;
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      yield* environment({ PRIVATE_KEY: alice.hex, BOT_KEY: bob.hex, RPC_URL: httpUrl });
      const printed: Array<string> = [];
      vi.spyOn(console, "log").mockImplementation((line) => void printed.push(line));
      // these two run before anybody can write the address in my-account.ts
      const before = (name: string) => page(["contract.ts", "key.ts", name]);
      const run = (...names: ReadonlyArray<string>) =>
        page(["key.ts", "my-account.ts", "app.ts", ...names]);

      yield* before("fund.ts");
      assert.strictEqual(yield* Token(USDC).balanceOf(owner), 200_000_000n);
      yield* before("deploy.ts");
      assert.deepStrictEqual(printed, [MINE]);
      const nonce = yield* Eth.getTransactionCount(owner, "latest");
      yield* before("deploy.ts");
      assert.deepStrictEqual(printed, [MINE, MINE]);
      assert.strictEqual(yield* Eth.getTransactionCount(owner, "latest"), nonce);

      // the first batch delegates, and the second carries nothing
      yield* run("deposit.ts", "main.ts");
      yield* run("deposit.ts", "main.ts");
      const sent = yield* Effect.forEach(printed.slice(2), (line) =>
        Eth.getTransactionReceipt(line.slice("Deposited: ".length) as Hash.Hash),
      );
      assert.deepStrictEqual(
        sent.map((receipt) => [receipt?.status, receipt?.type]),
        [
          ["success", "eip7702"],
          ["success", "eip1559"],
        ],
      );
      assert.strictEqual(yield* delegateOf(owner), MINE);
      assert.strictEqual(yield* Token(VAULT).balanceOf(owner), 200_000_000n);

      // under another contract, a batch is refused until the account is told to move
      yield* Delegation.set(yield* deploy(PlainCode)).pipe(Effect.provide(Alice));
      const { deposit } = yield* page<{ readonly deposit: (amount: bigint) => Sent<unknown> }>([
        "deposit.ts",
      ]);
      const refused = yield* Effect.flip(deposit(1n)).pipe(
        Effect.provide(running(Delegation.erc7821(MINE))),
      );
      assert.propertyVal(refused, "_tag", "TxUnsupported");
      yield* run("move.ts");
      assert.strictEqual(yield* delegateOf(owner), MINE);

      // the contract with a second key, in the place of the first
      const other = yield* deploy(BotCode);
      const next = (...names: ReadonlyArray<string>) =>
        page(["key.ts", "my-account.ts", "app.ts", ...names], (code) =>
          code.replace(MINE, other).replace(`"0x…"`, `"${carol.address}"`),
        );
      yield* next("move.ts");
      assert.strictEqual(yield* delegateOf(owner), other);
      yield* Anvil.dealERC20(owner, USDC, 100_000_000n);
      printed.length = 0;
      yield* next("bot.ts", "try-bot.ts");
      assert.deepStrictEqual(printed, ["Paid", "Paid", "Not sent: 2000000 left for today"]);
      assert.strictEqual(yield* Token(USDC).balanceOf(carol.address), 10_000_000n);
    }).pipe(quickly),
  );
});

/** Entry point 0.9, where OpenZeppelin's `Account` has it. */
const entryPoint = Effect.gen(function* () {
  const { address } = yield* TestBundler.deployEntryPoint("0.9", initCode("0.9"));
  yield* Anvil.setCode(EntryPoint.v09.address, yield* Eth.getCode(address));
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

anvil("guides/your-own-account: a second key", (it) => {
  const [bot, shop] = [bob.address, carol.address];

  it.effect("spends its limit each day, and nothing once the owner stopped", () =>
    Effect.gen(function* () {
      yield* money;
      const { Mine, Owner } = yield* withBot;
      const { allow, pay } = yield* page<Bot>(["bot.ts"]);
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
        Hash.keccak256Hex(Hex.concat(Hex.padStart(key, 32), slot));
      const slot = yield* under(USDC, yield* under(bot, root));
      assert.strictEqual(BigInt(yield* Eth.getStorageAt(owner, slot)), 7n);
    }).pipe(quickly),
  );

  it.effect("a call that reverts takes the others back, and says why", () =>
    Effect.gen(function* () {
      yield* money;
      const { Owner } = yield* owned;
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
      const { Mine } = yield* owned;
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
      const { Mine: shown } = yield* programs<Own>("reference/delegation/batching", [
        "plain-account.ts",
      ]);
      const Mine = { ...shown, address: yield* deploy(PlainCode) };
      const Owner = running(Mine);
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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect("the same program, by an account that has no ether", () =>
    Effect.gen(function* () {
      yield* money;
      yield* entryPoint;
      // the environment of the process is the one of another suite, which runs meanwhile
      const settings = ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            RPC_URL: (yield* AnvilNode.AnvilNode).httpUrl,
            PRIVATE_KEY: alice.hex,
            SERVICE_URL: "http://127.0.0.1:1",
          },
        }),
      );
      const operations: Array<boolean> = [];
      const node = yield* Effect.context<Transport.Transport>();
      const bundler = yield* Layer.build(TestBundler.layer()).pipe(
        Effect.provideContext(node),
        Effect.map(Context.get(Bundler.Bundler)),
      );
      const { request } = bundler.transport;
      const recorded: typeof request = (method, params) => {
        if (method === "eth_sendUserOperation") {
          const [operation] = params as readonly [{ readonly eip7702Auth?: unknown }];
          operations.push(operation.eip7702Auth !== undefined);
        }
        return request(method, params);
      };
      const service = {
        bundler: Layer.succeed(Bundler.Bundler)(
          Object.assign(bundler, {
            transport: Object.assign(bundler.transport, { request: recorded }),
          }),
        ),
        paymaster: TestPaymaster.layer().pipe(Layer.provide(Layer.succeedContext(node))),
      };
      vi.stubGlobal("service", service);
      const { Sponsored, deposit, deployment, Mine } = yield* page<
        Own & {
          readonly deposit: (amount: bigint) => Sent<unknown>;
          readonly Sponsored: Layer.Layer<
            Signer.Signer | Signer.Sender | Transport.Transport,
            unknown
          >;
        }
      >(["contract.ts", "key.ts", "my-account.ts", "deposit.ts", "sponsored.ts"], (code) =>
        code
          .replace("Bundler.layer(service)", "globalThis.service.bundler")
          .replace("Paymaster.layer(service)", "globalThis.service.paymaster"),
      );
      yield* Tx.send(deployment).pipe(as(carol));
      yield* Anvil.setBalance(owner, 0n);
      yield* Effect.andThen(deposit(3n), deposit(4n)).pipe(
        Effect.provide(Layer.provide(Sponsored, settings)),
      );
      assert.strictEqual(yield* Token(VAULT).balanceOf(owner), 7n);
      assert.strictEqual(yield* Eth.getBalance(owner, "latest"), 0n);
      assert.deepStrictEqual(operations, [true, false]);
      assert.strictEqual(yield* delegateOf(owner), Mine.address);

      // its key still sends for itself, and stops
      yield* Anvil.setBalance(owner, 10n ** 18n);
      yield* Delegation.revoke.pipe(Effect.provide(Alice));
      assert.isTrue(Option.isNone(yield* Delegation.of(owner)));
    }).pipe(quickly),
  );
});

anvil("guides/your-own-account: contracts that are refused", (it) => {
  it.effect("sends nothing where nobody deployed the contract", () =>
    Effect.gen(function* () {
      yield* money;
      const { deposit, Mine } = yield* page<
        Own & { readonly deposit: (amount: bigint) => Sent<unknown> }
      >(["my-account.ts", "deposit.ts"]);
      const refused = yield* Effect.flip(deposit(1n)).pipe(Effect.provide(running(Mine)));
      assert.propertyVal(refused, "_tag", "TxUnsupported");
      assert.strictEqual(yield* delegateOf(owner), undefined);
    }).pipe(quickly),
  );

  it.effect("a contract without `validateUserOp` is refused, and nothing is sent", () =>
    Effect.gen(function* () {
      yield* money;
      yield* entryPoint;
      yield* Anvil.setCode(basic.address, basic.code);
      const App = SmartAccount.signer(
        SmartAccount.eip7702(Delegation.erc7821(basic.address), { entryPoint: EntryPoint.v09 }),
      ).pipe(Layer.provide([Alice, TestBundler.layer()]));
      const error = yield* Effect.flip(Tx.send(Token(USDC).transfer(bob.address, 1n))).pipe(
        Effect.provide(App),
      );
      assert.strictEqual(error._tag, "SignerError");
      assert.include(error.message, "reverted while it checked the operation");
      assert.strictEqual(yield* delegateOf(owner), undefined);
    }).pipe(quickly),
  );
});
