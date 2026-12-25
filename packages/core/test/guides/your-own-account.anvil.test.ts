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
  Signature,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestBundler, TestPaymaster } from "../../src/testing.ts";
import { InsufficientBalance, Nft, Probe, Token } from "../contract/definitions.ts";
import { delegateOf } from "../delegation/kit.ts";
import * as MyCode from "../fixtures/contracts/MyAccount.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import * as PlainCode from "../fixtures/contracts/PlainAccount.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { basic } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { environment, filesOf, programs } from "../harness/page.ts";
import { Alice, alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";
import {
  type App,
  money,
  owner,
  page,
  running,
  type Sent,
  type Services,
  USDC,
} from "./ownAccount.ts";

// `guides/your-own-account`: every file the page shows is run as the page has it. The contract is the
// one of the fixtures, which is the one of the page.

const PAGE = "guides/your-own-account";

/** Where the contract of the page is, compiled as the fixtures are: what `deploy.ts` prints. */
const MINE = "0x15b59e9720d1e387b0997abbf64d186df74f88a9" as Address.Address;

const as = (account: typeof alice) => Effect.provide(Signer.privateKey(keyOf(account)));

/** The contract of the page on the chain, and the signer of its owner. */
const owned = Effect.gen(function* () {
  const { contract } = yield* page<App>(PAGE, ["app.ts"]);
  yield* Tx.send(contract).pipe(Effect.provide(Alice));
  const Mine = Delegation.erc7821(yield* Deploy.address(contract));
  return { Mine, Owner: running(Mine) };
});

// The test of the page is a test file: it gives its suite to this one. Its node is its own.
await Effect.runPromise(
  Effect.scoped(
    programs(PAGE, ["app.ts", "account.test.ts"], undefined, { MyAccount: MyCode.creation }),
  ),
);

describe("the contracts of the pages", () => {
  const words = (source: string) => source.replaceAll(/\s+/g, "");
  it.effect.each([
    ["MyAccount", PAGE],
    ["BotAccount", "guides/bot-key"],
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

  it.effect("the contract once, then two people paid at once, twice", () =>
    Effect.gen(function* () {
      yield* environment({ PRIVATE_KEY: alice.hex });
      const printed: Array<string> = [];
      vi.spyOn(console, "log").mockImplementation((line) => void printed.push(line));
      const run = (...names: ReadonlyArray<string>) => page(PAGE, ["app.ts", ...names]);

      yield* run("deploy.ts");
      assert.deepStrictEqual(printed, [MINE]);
      const nonce = yield* Eth.getTransactionCount(owner, "latest");
      yield* run("deploy.ts");
      assert.deepStrictEqual(printed, [MINE, MINE]);
      assert.strictEqual(yield* Eth.getTransactionCount(owner, "latest"), nonce);

      const held = Effect.forEach([bob, carol], ({ address }) => Eth.getBalance(address, "latest"));
      const before = yield* held;
      // the first payment delegates, and the second carries nothing
      yield* run("pay.ts", "main.ts");
      yield* run("pay.ts", "main.ts");
      const sent = yield* Effect.forEach(printed.slice(2), (line) =>
        Eth.getTransactionReceipt(line.slice("Paid: ".length) as Hash.Hash),
      );
      assert.deepStrictEqual(
        sent.map((receipt) => [receipt?.status, receipt?.type]),
        [
          ["success", "eip7702"],
          ["success", "eip1559"],
        ],
      );
      assert.strictEqual(yield* delegateOf(owner), MINE);
      assert.deepStrictEqual(
        yield* held,
        before.map((wei) => wei + 2n * 10n ** 18n),
      );

      // under another contract, a payment is refused until the account is told to move
      yield* Delegation.set(yield* deploy(PlainCode)).pipe(Effect.provide(Alice));
      const { pay } = yield* page<{
        readonly pay: (people: ReadonlyArray<Address.Address>, each: bigint) => Sent<unknown>;
      }>(PAGE, ["pay.ts"]);
      const refused = yield* Effect.flip(pay([bob.address, carol.address], 1n)).pipe(
        Effect.provide(running(Delegation.erc7821(MINE))),
      );
      assert.propertyVal(refused, "_tag", "TxUnsupported");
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

  it.effect("a call that reverts takes the others back, and says why", () =>
    Effect.gen(function* () {
      yield* money;
      const { Owner } = yield* owned;
      const calls = [
        Token(USDC).transfer(carol.address, 1n),
        Token(USDC).transfer(carol.address, 2_000_000_000n),
      ];
      const error = yield* Effect.flip(Tx.send(calls, { batch: "atomic" })).pipe(
        Effect.provide(Owner),
      );
      assert(error._tag === "TxReverted");
      assert.instanceOf(error.reason, InsufficientBalance);
      // the contract gives the error of the call, and not its place
      assert.strictEqual(error.call, undefined);
      assert.strictEqual(yield* Token(USDC).balanceOf(carol.address), 0n);
    }).pipe(quickly),
  );

  it.effect("a batch function of its own, that says which call failed", () =>
    Effect.gen(function* () {
      yield* money;
      const { Mine: shown } = yield* programs<{ readonly Mine: Delegation.Delegate }>(
        "reference/delegation/batching",
        ["plain-account.ts"],
      );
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

/** Entry point 0.9, where OpenZeppelin's `Account` has it. */
const entryPoint = Effect.gen(function* () {
  const { address } = yield* TestBundler.deployEntryPoint("0.9", initCode("0.9"));
  yield* Anvil.setCode(EntryPoint.v09.address, yield* Eth.getCode(address));
});

anvil("guides/your-own-account: gas paid by someone else", (it) => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect("the same calls, from an account that has no ether", () =>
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
      const { Mine } = yield* owned;
      const { Sponsored } = yield* page<{ readonly Sponsored: Layer.Layer<Services, unknown> }>(
        "reference/erc4337/smart-account/simple7702",
        ["sponsored.ts"],
        (code) =>
          code
            .replace(/0x5FbDB2315678afecb367f032d93F642f64180aa3/, Mine.address)
            .replace("Bundler.layer(service)", "globalThis.service.bundler")
            .replace("Paymaster.layer(service)", "globalThis.service.paymaster"),
      );
      const give = (amount: bigint) =>
        Tx.send(
          [Token(USDC).transfer(bob.address, amount), Token(USDC).transfer(bob.address, 1n)],
          {
            batch: "atomic",
          },
        );
      yield* Anvil.setBalance(owner, 0n);
      yield* Effect.andThen(give(3n), give(4n)).pipe(
        Effect.provide(Layer.provide(Sponsored, settings)),
      );
      assert.strictEqual(yield* Token(USDC).balanceOf(bob.address), 9n);
      assert.strictEqual(yield* Eth.getBalance(owner, "latest"), 0n);
      assert.deepStrictEqual(operations, [true, false]);
      assert.strictEqual(yield* delegateOf(owner), Mine.address);

      // its key still sends for itself, and stops
      yield* Anvil.setBalance(owner, 10n ** 18n);
      yield* Delegation.revoke.pipe(Effect.provide(Alice));
      assert.isTrue(Option.isNone(yield* Delegation.get(owner)));
    }).pipe(quickly),
  );
});

anvil("guides/your-own-account: contracts that are refused", (it) => {
  it.effect("sends nothing where nobody deployed the contract", () =>
    Effect.gen(function* () {
      yield* money;
      const calls = [Token(USDC).transfer(bob.address, 1n), Token(USDC).transfer(bob.address, 1n)];
      const refused = yield* Effect.flip(Tx.send(calls, { batch: "atomic" })).pipe(
        Effect.provide(running(Delegation.erc7821(MINE))),
      );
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
