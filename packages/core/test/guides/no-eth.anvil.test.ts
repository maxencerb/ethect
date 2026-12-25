import { assert, it } from "@effect/vitest";
import { ConfigProvider, Context, Effect, Layer, Option, Redacted } from "effect";
import { createElement, type FunctionComponent } from "react";
import { vi } from "vite-plus/test";
import { base } from "../../src/chains.ts";
import { EntryPoint, Passkey, Paymaster, SmartAccount } from "../../src/erc4337.ts";
import {
  Address,
  type Call,
  Delegation,
  Eip1193,
  Erc20,
  type Hex,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth, type Receipt } from "../../src/rpc.ts";
import { AnvilNode, TestBundler, TestPaymaster, TestWallet } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import { chain } from "../erc4337/delegated.ts";
import { ether, key } from "../erc4337/kit.ts";
import { page } from "../harness/browser.ts";
import { environment } from "../harness/page.ts";
import { browser } from "./browser.ts";
import {
  edited,
  guide,
  paid,
  type Post,
  route,
  served,
  SHOP,
  USDC,
  usdc,
  World,
} from "./gasless.ts";

// The programs of `guides/no-eth`, taken from the page. The wallet that takes a paymaster is a
// smart account that asks the URL it is given, as ERC-7677 has it.

type Sent = Effect.Effect<
  Receipt.Receipt,
  Tx.Failure<never>,
  Signer.Signer | Signer.Sender | Transport.Transport
>;
type Account = Layer.Layer<Signer.Signer | Signer.Sender | Transport.Transport, unknown>;

/** What the files of the page export. */
interface Guide {
  readonly payment: Call.Call<unknown, unknown>;
  readonly pay: (sponsor: string) => Sent;
  readonly PayButton: FunctionComponent<{ readonly sponsor: string }>;
  readonly sponsorFor: (account: Address.Address) => Promise<string>;
  readonly POST: Post;
  readonly way: (
    me: Address.Address,
  ) => Effect.Effect<
    { readonly who: string; readonly missing?: bigint; readonly fee?: bigint },
    unknown,
    Signer.Sender | Transport.Transport | Call.Reader
  >;
  readonly Account: Account;
}

/** One USDC. */
const USD = 1_000_000n;

const files = (...names: ReadonlyArray<string>) => guide<Guide>("guides/no-eth", ...names);

/** What an app sends a wallet, of `wallet_sendCalls`. */
interface Batch {
  readonly calls: ReadonlyArray<{ readonly to: string; readonly data: Hex.Hex }>;
  readonly capabilities: { readonly paymasterService: { readonly url: string } };
}

/** A wallet whose account is a contract, and that asks the paymaster an app names. */
const Sponsored = Effect.gen(function* () {
  const { request } = yield* Transport.Transport;
  const Account = SmartAccount.coinbase().pipe(Effect.provide(Signer.privateKey(key(0))));
  const { address } = yield* Account;
  const batches = new Map<string, Tx.Pending>();
  const asked: Array<string> = [];
  const { provider } = yield* Eip1193.make((method, params) => {
    asked.push(method);
    const [first] = params as readonly [unknown];
    const answer = Effect.gen(function* () {
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return [address];
        case "eth_chainId":
          return "0x2105";
        case "wallet_getCapabilities":
          return {
            "0x2105": { atomic: { status: "supported" }, paymasterService: { supported: true } },
          };
        case "wallet_sendCalls": {
          const { calls, capabilities } = first as Batch;
          const service = base.pipe(Transport.http(capabilities.paymasterService.url));
          const Mine = SmartAccount.sponsored(Account).pipe(
            Layer.provide(Paymaster.layer(service)),
          );
          const pending = yield* Tx.submit(
            calls.map(({ to, data }) => ({ to: Address.makeUnsafe(to), data })),
          ).pipe(Effect.provide(Mine));
          const id = `batch-${batches.size}`;
          batches.set(id, pending);
          return { id };
        }
        case "wallet_getCallsStatus": {
          const Mine = SmartAccount.signer(Account);
          const [{ transactionHash }] = (yield* Tx.wait(batches.get(first as string)!).pipe(
            Effect.provide(Mine),
          )) as unknown as readonly [Receipt.Receipt];
          const receipt = yield* request("eth_getTransactionReceipt", [transactionHash]);
          return {
            version: "2.0.0",
            id: first,
            chainId: "0x2105",
            status: 200,
            atomic: true,
            receipts: [receipt],
          };
        }
        default:
          return yield* Effect.fail({ code: 4200, message: `No ${method}` });
      }
    });
    return Effect.mapError(answer, (error) => ({
      code: "code" in error && typeof error.code === "number" ? error.code : -32603,
      message: error.message,
    }));
  });
  return { address, asked, Wallet: Signer.wallet(provider) };
});

const cleared = Effect.addFinalizer(() =>
  Effect.sync(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }),
);

/** The server of the app, with the route of the page and a ticket for `account`. */
const app = Effect.fnUntraced(function* (account: Address.Address) {
  const { origin, asked, routes } = yield* served;
  vi.stubEnv("SERVICE_URL", `${origin}/service`);
  vi.stubGlobal("newTicket", async (whose: Address.Address) => `of-${whose}`);
  vi.stubGlobal("accountOfTicket", async (ticket: string | null) =>
    ticket === `of-${account}` ? account : undefined,
  );
  yield* cleared;
  const { POST, sponsorFor } = yield* files("sponsor.ts", "ticket.ts");
  routes["/api/sponsor"] = POST;
  const sponsor = (yield* Effect.promise(() => sponsorFor(account))).replace(
    "https://example.com",
    origin,
  );
  return { asked, sponsor };
});

it.live("a wallet that takes a paymaster: the person pays the price, and no gas", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { address, asked: wallet, Wallet } = yield* Sponsored;
    const { asked, sponsor } = yield* app(address);
    const { pay, way } = yield* files("payment.ts", "pay-wallet.ts", "way.ts");
    yield* paid(address, 100n * USD);

    const found = yield* way(address).pipe(Effect.provide(Wallet));
    assert.deepStrictEqual(found, { who: "you" });
    // nobody was asked for anything yet
    assert.notInclude(wallet, "wallet_sendCalls");
    assert.deepStrictEqual(asked, []);

    // a ticket that is too old: the wallet hears no, and gives an error that does not say what it did
    const refused = yield* Effect.flip(pay(`${sponsor}-old`)).pipe(Effect.provide(Wallet));
    assert.strictEqual(refused._tag, "TxLost");
    assert.include(String(refused.cause), "The network fee of this is not on us");
    assert.deepStrictEqual(asked, []);

    // the button of the page, whose `run` runs with this wallet
    const seen = yield* browser({});
    const node = yield* Effect.context<Transport.Transport>();
    const context = Context.merge(node, yield* Layer.build(Wallet));
    vi.stubGlobal("run", (effect: Sent) =>
      Effect.runPromiseExit(Effect.provideContext(effect, context)),
    );
    const { PayButton } = yield* edited<Guide>(
      (code) => code.replace('import { run } from "./ethect";', ""),
      "guides/no-eth",
      "payment.ts",
      "pay-wallet.ts",
      "PayButton.tsx",
    );
    yield* seen.render(createElement(PayButton, { sponsor }));
    yield* seen.click("Pay 40 USDC");
    yield* seen.shows("Confirm in your wallet");
    yield* seen.shows("Paid, and the network fee is on us");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n * USD);
    assert.strictEqual(yield* Eth.getBalance(address), 0n);
    // the service was asked for the chain and the policy of the app
    assert.deepStrictEqual(
      asked.map(({ method, params }) => [method, params[2], params[3]]),
      ["pm_getPaymasterStubData", "pm_getPaymasterData"].map((method) => [
        method,
        "0x2105",
        { sponsorshipPolicyId: "sp_example" },
      ]),
    );
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("the route: no ticket, the account of somebody else, another method", () =>
  Effect.gen(function* () {
    const [ada, eve] = [accounts[1]!.address, accounts[2]!.address];
    const { asked, sponsor } = yield* app(ada);
    const codeOf = (url: string, body: unknown) =>
      Effect.promise(async () => {
        const answer = await fetch(url, { method: "POST", body: JSON.stringify(body) });
        return ((await answer.json()) as { readonly error: { readonly code: number } }).error.code;
      });
    const ask = (method: string, sender?: string) => ({
      id: 1,
      method,
      params: [{ sender }, EntryPoint.v06.address, "0x1", {}],
    });
    const DATA = "pm_getPaymasterData";
    const [none] = sponsor.split("?") as [string];
    for (const [url, body, code] of [
      [none, ask(DATA, ada), -32501],
      [none, ask(DATA), -32501],
      [`${none}?ticket=of-${eve}`, ask(DATA, eve), -32501],
      [sponsor, ask(DATA, eve), -32501],
      [sponsor, ask(DATA), -32501],
      [sponsor, { ...ask(DATA), params: { sender: ada } }, -32501],
      [sponsor, ask("eth_sendUserOperation", ada), -32601],
      [sponsor, [ask(DATA, ada)], -32601],
      [sponsor, null, -32601],
    ] as const)
      assert.strictEqual(yield* codeOf(url, body), code, JSON.stringify([url, body]));
    assert.deepStrictEqual(asked, []);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("a wallet that takes none: they pay, or nobody can, and what is missing is enough", () =>
  Effect.gen(function* () {
    yield* usdc;
    const me = accounts[2]!.address;
    const { pay, payment, way } = yield* files("payment.ts", "pay-wallet.ts", "way.ts");
    yield* paid(me, 100n * USD);
    const { provider } = yield* TestWallet.make({ accounts: [me] });
    const Wallet = Signer.wallet(provider);
    const asking = way(me).pipe(Effect.provide(Wallet));

    yield* Anvil.setBalance(me, ether);
    const them = yield* asking;
    assert.strictEqual(them.who, "them");
    assert.isAbove(Number(them.fee), 0);

    yield* Anvil.setBalance(me, 1n);
    const nobody = yield* asking;
    assert.strictEqual(nobody.who, "nobody");
    // the button would have failed there, with nothing sent
    const failed = yield* pay("https://example.com").pipe(Effect.provide(Wallet), Effect.flip);
    assert.strictEqual(failed._tag, "TxUnsupported");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 0n);

    yield* Anvil.setBalance(me, 1n + nobody.missing!);
    assert.strictEqual((yield* asking).who, "them");
    yield* Tx.send(payment).pipe(Effect.provide(Wallet));
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n * USD);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("somebody with no wallet: an account with a passkey pays, and never has ether", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { origin, routes } = yield* served;
    const { dialogs } = yield* page(origin);
    const passkey = yield* Passkey.create({ name: "Ada" }).pipe(Effect.provide(Passkey.browser));
    yield* cleared;
    vi.stubEnv("SERVICE_URL", `${origin}/service`);
    const { address } = yield* SmartAccount.coinbasePasskey(passkey);
    vi.stubGlobal("accountOfSession", async () => address);
    // the account and its route are those of the guide this page sends to
    const { POST } = yield* route<Guide>();
    routes["/api/gas"] = POST;
    const { pay } = yield* guide<{
      readonly pay: (passkey: Passkey.Credential) => Effect.Effect<Receipt.Receipt, unknown>;
    }>("guides/no-eth", "payment.ts", "guides/smart-accounts/smart-account.ts", "pay-passkey.ts");
    yield* paid(address, 100n * USD);

    const receipt = yield* pay(passkey);
    assert.strictEqual(receipt.status, "success");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n * USD);
    assert.strictEqual(yield* Eth.getBalance(address), 0n);
    assert.deepStrictEqual(dialogs, ["create", "get"]);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("a key with no ether pays from its own address, and is a smart account after", () =>
  Effect.gen(function* () {
    yield* usdc;
    yield* chain("0.8");
    yield* cleared;
    // the service, for entry point 0.8
    vi.stubGlobal("service", { bundler: TestBundler.layer(), paymaster: TestPaymaster.layer() });
    const { Account, payment } = yield* edited<Guide>(
      (code) =>
        code
          .replace("Bundler.layer(service)", "globalThis.service.bundler")
          .replace("Paymaster.layer(service)", "globalThis.service.paymaster")
          .replace("Layer.provide([", "Layer.provide([Transport.layer(base)]), Layer.provide(["),
      "guides/no-eth",
      "payment.ts",
      "pay-key.ts",
    );
    const { address } = accounts[3]!;
    yield* Anvil.setBalance(address, 0n);
    yield* paid(address, 100n * USD);
    const Environment = ConfigProvider.layer(
      ConfigProvider.fromEnv({ env: { PRIVATE_KEY: Redacted.value(key(3)), SERVICE_URL: "/" } }),
    );
    yield* Tx.send(payment).pipe(Effect.provide(Account.pipe(Layer.provide(Environment))));
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n * USD);
    assert.strictEqual(yield* Erc20(USDC).balanceOf(address), 60n * USD);
    assert.strictEqual(yield* Eth.getBalance(address), 0n);
    assert.isTrue(Option.isSome(yield* Delegation.of(address)));
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("with no service: a new key pays on a copy of Base, and ends with no ether", () =>
  Effect.gen(function* () {
    yield* usdc;
    yield* chain("0.8");
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    yield* environment({ PRIVATE_KEY: Redacted.value(key(4)) });
    yield* Anvil.setBalance(accounts[4]!.address, 0n);
    const lines: Array<unknown> = [];
    const log = vi.spyOn(console, "log").mockImplementation((line) => void lines.push(line));
    yield* edited(
      (code) => code.replace("http://127.0.0.1:8545", httpUrl),
      "guides/no-eth",
      "payment.ts",
      "try-key.ts",
    ).pipe(Effect.ensuring(Effect.sync(() => log.mockRestore())));
    const [{ transactionHash, ether }] = lines as [{ transactionHash: Hex.Hex; ether: bigint }];
    assert.strictEqual(ether, 0n);
    assert.strictEqual((yield* Eth.getTransactionReceipt(transactionHash))?.status, "success");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n * USD);
  }).pipe(Effect.scoped, Effect.provide(World)),
);
