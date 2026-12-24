import { assert, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { vi } from "vite-plus/test";
import { base } from "../../src/chains.ts";
import { EntryPoint, Passkey, Paymaster, SmartAccount } from "../../src/erc4337.ts";
import {
  Address,
  type Call,
  Eip1193,
  Erc20,
  type Hex,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth, type Receipt } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import { bob as SHOP, ether, key } from "../erc4337/kit.ts";
import { page } from "../harness/browser.ts";
import { guide, paid, type Post, served, USDC, usdc, World } from "./gasless.ts";

// The programs of `guides/no-eth`, taken from the page. The wallet that takes a paymaster is a
// smart account that asks the URL it is given, as ERC-7677 has it.

/** What the files of the page export. */
interface Guide {
  readonly pay: (
    shop: Address.Address,
    price: bigint,
    sponsor: string,
  ) => Effect.Effect<
    Receipt.Receipt,
    Tx.Failure<never>,
    Signer.Signer | Signer.Sender | Transport.Transport
  >;
  readonly sponsorFor: (account: Address.Address) => Promise<string>;
  readonly POST: Post;
  readonly way: (
    payment: Call.Call<unknown, unknown>,
    me: Address.Address,
  ) => Effect.Effect<
    { readonly who: string; readonly missing?: bigint; readonly fee?: bigint },
    unknown,
    Signer.Sender | Transport.Transport | Call.Reader
  >;
  readonly open: (passkey: Passkey.Credential) => {
    readonly pay: (shop: Address.Address, price: bigint) => Promise<Receipt.Receipt>;
    readonly signOut: () => Promise<void>;
  };
}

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
            Layer.provide(FetchHttpClient.layer),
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

/** The server of the app, with the route of the page and a ticket for `account`. */
const app = Effect.fnUntraced(function* (account: Address.Address) {
  const { origin, asked, routes } = yield* served;
  vi.stubGlobal("SERVICE_URL", `${origin}/service`);
  vi.stubGlobal("newTicket", async (whose: Address.Address) => `of-${whose}`);
  vi.stubGlobal("accountOf", async (ticket: string | null) =>
    ticket === `of-${account}` ? account : undefined,
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
  const { POST, sponsorFor } = yield* files("sponsor.ts");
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
    const { pay, way } = yield* files("pay.ts", "way.ts");
    yield* paid(address, 100n);

    const payment = Erc20(USDC).transfer(SHOP, 40n);
    const found = yield* way(payment, address).pipe(Effect.provide(Wallet));
    assert.deepStrictEqual(found, { who: "you" });
    // nobody was asked for anything yet
    assert.notInclude(wallet, "wallet_sendCalls");
    assert.deepStrictEqual(asked, []);

    const receipt = yield* pay(SHOP, 40n, sponsor).pipe(Effect.provide(Wallet));
    assert.strictEqual(receipt.status, "success");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n);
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
    const me = accounts[1]!.address;
    const { pay, way } = yield* files("pay.ts", "way.ts");
    yield* paid(me, 100n);
    const { provider } = yield* TestWallet.make({ accounts: [me] });
    const Wallet = Signer.wallet(provider);
    const payment = Erc20(USDC).transfer(SHOP, 40n);
    const asking = way(payment, me).pipe(Effect.provide(Wallet));

    yield* Anvil.setBalance(me, ether);
    const them = yield* asking;
    assert.strictEqual(them.who, "them");
    assert.isAbove(Number(them.fee), 0);

    yield* Anvil.setBalance(me, 1n);
    const nobody = yield* asking;
    assert.strictEqual(nobody.who, "nobody");
    // the button would have failed there, with nothing sent
    const failed = yield* pay(SHOP, 40n, "https://example.com").pipe(
      Effect.provide(Wallet),
      Effect.flip,
    );
    assert.strictEqual(failed._tag, "TxUnsupported");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 0n);

    yield* Anvil.setBalance(me, 1n + nobody.missing!);
    assert.strictEqual((yield* asking).who, "them");
    yield* Tx.send(payment).pipe(Effect.provide(Wallet));
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("somebody with no wallet: an account with a passkey pays, and never has ether", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { origin, routes } = yield* served;
    const { dialogs } = yield* page(origin);
    const passkey = yield* Passkey.create({ name: "Ada" }).pipe(Effect.provide(Passkey.browser));
    vi.stubGlobal("SERVICE_URL", `${origin}/service`);
    const { address } = yield* SmartAccount.coinbasePasskey(passkey);
    vi.stubGlobal("accountOfSession", async () => address);
    // the route is the one of the guide this page sends to
    const { POST } = yield* guide<Guide>("guides/smart-accounts", "gas.ts");
    routes["/api/gas"] = POST;
    const { open } = yield* files("passkey.ts");
    yield* paid(address, 100n);

    const account = open(passkey);
    yield* Effect.addFinalizer(() => Effect.promise(() => account.signOut()));
    const receipt = yield* Effect.promise(() => account.pay(SHOP, 40n));
    assert.strictEqual(receipt.status, "success");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 40n);
    assert.strictEqual(yield* Eth.getBalance(address), 0n);
    assert.deepStrictEqual(dialogs, ["create", "get"]);
  }).pipe(Effect.scoped, Effect.provide(World)),
);
