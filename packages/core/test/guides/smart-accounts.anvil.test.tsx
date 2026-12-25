import { assert, it } from "@effect/vitest";
import { ConfigProvider, Deferred, Effect, Layer, ManagedRuntime, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import type { FunctionComponent } from "react";
import { vi } from "vite-plus/test";
import { base } from "../../src/chains.ts";
import { Bundler, EntryPoint, Passkey, Paymaster, SmartAccount } from "../../src/erc4337.ts";
import { Address, Erc20, Signer, Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import { page } from "../harness/browser.ts";
import { bob, key } from "../erc4337/kit.ts";
import { browser } from "./browser.ts";
import {
  type Asked,
  guide,
  paid,
  route,
  type Post,
  served,
  SHOP,
  USDC,
  usdc,
  World,
} from "./gasless.ts";

// The files of `guides/smart-accounts`, taken from the page. What surrounds them is what a person has:
// a browser with a passkey, the server of the app with the route of the page, a service behind it that
// sends and pays, and Base. Here the service is `TestBundler` with a paymaster that signs, and Base is an
// anvil with its chain id, where a token is at the address of USDC.

const GUIDE = "guides/smart-accounts";
const PAGE = ["smart-account.ts", "pay.ts"];

/** What a page of the guide runs with. */
type Visit =
  | Signer.Signer
  | Signer.Sender
  | Passkey.Passkey
  | Bundler.Bundler
  | Paymaster.Paymaster
  | Transport.Transport;

/** What the files of the page export. */
interface Guide {
  readonly POST: Post;
  readonly Shop: FunctionComponent;
  readonly passkeyAccount: (passkey: Passkey.Credential) => Layer.Layer<Visit, unknown>;
  readonly signUp: Effect.Effect<Passkey.Credential, unknown>;
  readonly Treasury: Layer.Layer<Signer.Signer | Signer.Sender | Transport.Transport, unknown>;
}

const cleared = Effect.addFinalizer(() =>
  Effect.sync(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }),
);

/** The memory of one browser, which lasts from one visit to the next. */
const storage = () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => void kept.set(key, text),
    removeItem: (key: string) => void kept.delete(key),
  });
  return kept;
};

/** The server of the app, with the route of the page. */
const app = Effect.gen(function* () {
  yield* usdc;
  yield* cleared;
  const server = yield* served;
  const { dialogs } = yield* page(server.origin);
  vi.stubEnv("SERVICE_URL", `${server.origin}/service`);
  const { POST } = yield* guide<Guide>(GUIDE, "gas.ts");
  server.routes["/api/gas"] = POST;
  const sends = () =>
    server.asked.filter(({ method }) => method === "eth_sendUserOperation").length;
  return { ...server, dialogs, POST, sends };
});

const PRICE = 1_500_000n;

it.live("the page: a person with a passkey and no ether pays, and comes back", () =>
  Effect.gen(function* () {
    const { origin, asked, dialogs, routes, sends } = yield* app;
    storage();
    const { createElement } = yield* Effect.promise(() => import("react"));
    const visit = Effect.gen(function* () {
      const seen = yield* browser({ url: origin, localStorage });
      const { Shop } = yield* guide<Guide>(GUIDE, ...PAGE, "Shop.tsx");
      yield* seen.render(createElement(Shop));
      return seen;
    });

    // somebody new, who first closes the dialog
    const ada = yield* Effect.gen(function* () {
      const seen = yield* visit;
      const create = navigator.credentials.create.bind(navigator.credentials);
      navigator.credentials.create = () =>
        Promise.reject(new DOMException("Closed", "NotAllowedError"));
      yield* seen.click("Create my account");
      yield* seen.shows("passkey");
      navigator.credentials.create = create;
      yield* seen.click("Create my account");
      yield* seen.shows("Send USDC on Base to 0x");
      const ada = Address.makeUnsafe(/0x[0-9a-f]{40}/.exec(seen.text())![0]);
      // the address is known, and nobody was asked for it
      assert.deepStrictEqual(asked, []);
      assert.strictEqual(yield* Eth.getCode(ada), "0x");

      yield* paid(ada, 2n * PRICE);
      yield* seen.click("Pay 1.5 USDC");
      yield* seen.shows("Paid: 0x");
      assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), PRICE);
      assert.deepStrictEqual(dialogs, ["create", "get"]);
      assert.strictEqual(yield* Eth.getBalance(ada), 0n);
      return ada;
    }).pipe(Effect.scoped);

    // the route of a real app does the same, for who is signed in
    vi.stubGlobal("accountOfSession", async () => ada);
    routes["/api/gas"] = (yield* route<Guide>()).POST;

    // the same browser knows them, and asks for nothing until they pay
    const seen = yield* visit;
    yield* seen.shows(`Send USDC on Base to ${ada}`);
    assert.lengthOf(dialogs, 2);
    yield* seen.click("Pay 1.5 USDC");
    yield* seen.shows("Paid: 0x");
    assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), 2n * PRICE);
    // there is nothing left: they read why, and no operation leaves
    yield* seen.click("Pay 1.5 USDC");
    yield* seen.shows("reverted");
    assert.strictEqual(sends(), 2);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("a page that is reloaded pays once, with a key for the payment", () =>
  Effect.gen(function* () {
    const { routes, dialogs, POST, sends } = yield* app;
    storage();
    const { passkeyAccount, signUp } = yield* guide<Guide>(GUIDE, ...PAGE);
    const passkey = yield* signUp;
    const visit = Effect.acquireRelease(
      Effect.sync(() =>
        ManagedRuntime.make(Layer.merge(passkeyAccount(passkey), Layer.fresh(Tx.Once.page))),
      ),
      (page) => Effect.promise(() => page.dispose()),
    );
    // one tab at a time, whose locks go with it
    const request = (_name: string, _options: unknown, held: () => Promise<unknown>) => held();
    vi.stubGlobal("navigator", { credentials: navigator.credentials, locks: { request } });
    const first = yield* visit;
    const ada = yield* Effect.promise(() => first.runPromise(Signer.address));
    yield* paid(ada, 100n);
    const order = (key: string) => Tx.sendOnce(Token(USDC).transfer(bob, 3n), { key });

    /** Clicks, and closes the page once the method left: the page never hears of the answer. */
    const closed = Effect.fnUntraced(function* (key: string, method: string) {
      const page = yield* visit;
      const left = Deferred.makeUnsafe<void>();
      routes["/api/gas"] = async (request) => {
        const asked = (await request.clone().json()) as Asked;
        const answer = await POST(request);
        if (asked.method !== method) return answer;
        Deferred.doneUnsafe(left, Effect.void);
        return new Promise<never>(() => {});
      };
      page.runFork(order(key));
      yield* Deferred.await(left);
      yield* Effect.promise(() => page.dispose());
      routes["/api/gas"] = POST;
    }, Effect.scoped);
    const again = (key: string) =>
      Effect.scoped(
        Effect.flatMap(visit, (page) =>
          Effect.promise(() => page.runPromise(Effect.result(order(key)))),
        ),
      );

    // the service has it: the next visit waits for that one
    yield* closed("order-1", "eth_getUserOperationReceipt");
    const paidOnce = yield* again("order-1");
    assert.strictEqual(paidOnce._tag, "Success");
    // the page closed before the service answered: what was signed is kept, and found by its hash
    yield* closed("order-2", "eth_sendUserOperation");
    const paidTwo = yield* again("order-2");
    assert.strictEqual(paidTwo._tag, "Success");

    assert.strictEqual(yield* Token(USDC).balanceOf(bob), 6n);
    assert.strictEqual(sends(), 2);
    assert.deepStrictEqual(dialogs, ["create", "get", "get"]);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

/** Sends a text to the route, and gives the status of its answer. */
const statusOf = (origin: string, body: string, headers: Record<string, string> = {}) =>
  Effect.promise(() =>
    fetch(`${origin}/api/gas`, { method: "POST", headers, body }).then(({ status }) => status),
  );

/** One request, as its text. */
const asking = (method: unknown, ...params: ReadonlyArray<unknown>) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });

it.live("the route: a thief gets nothing paid, signed in or not", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { origin, asked, routes } = yield* served;
    const ada = accounts[1]!.address;
    // as a page writes them
    const [mine, theirs] = [ada, accounts[2]!.address].map(Address.checksum);
    vi.stubEnv("SERVICE_URL", `${origin}/service`);
    vi.stubGlobal("accountOfSession", async (request: Request) =>
      request.headers.get("authorization") === "ada" ? ada : undefined,
    );
    yield* cleared;
    const { POST } = yield* route<Guide>();
    routes["/api/gas"] = POST;
    const signedIn = { authorization: "ada" };

    // a stranger, with a key, an account, calls and a policy of their own
    const ours = base.pipe(Transport.http(`${origin}/api/gas`));
    const Stranger = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
      Layer.provide([
        Signer.privateKey(key(3)),
        Paymaster.layer(ours, { context: { sponsorshipPolicyId: "sp_the_big_one" } }),
        Bundler.layer(ours),
      ]),
      Layer.provide(FetchHttpClient.layer),
    );
    yield* Effect.gen(function* () {
      const me = yield* Signer.address;
      const failed = yield* Effect.flip(Tx.send(Token(USDC).mint(me, 1n)));
      assert.strictEqual(failed._tag, "TransportError");
      assert.include(failed.message, "401");
      assert.strictEqual(yield* Token(USDC).balanceOf(me), 0n);
    }).pipe(Effect.provide(Stranger));

    const gas = "0x1c9c380"; // 30,000,000
    const operation = {
      nonce: "0x0",
      initCode: "0x",
      callData: "0x",
      callGasLimit: gas,
      verificationGasLimit: gas,
      preVerificationGas: gas,
      maxFeePerGas: "0xe8d4a51000",
      maxPriorityFeePerGas: "0xe8d4a51000",
    };
    const withOne = [
      "eth_estimateUserOperationGas",
      "eth_sendUserOperation",
      "pm_getPaymasterStubData",
      "pm_getPaymasterData",
    ] as const;
    // from the page of another site, which needs no permission to send a text
    assert.strictEqual(
      yield* statusOf(origin, asking("pm_getPaymasterData", { ...operation, sender: mine }), {
        "content-type": "text/plain",
        origin: "https://example.org",
      }),
      401,
    );
    // who is not signed in is told nothing else, whatever they send
    assert.strictEqual(yield* statusOf(origin, "{"), 401);

    // from here on, somebody who is signed in
    const status = (body: string) => statusOf(origin, body, signedIn);
    for (const body of [`[${asking("eth_chainId")}]`, "null", "{", "", "1", `"eth_chainId"`])
      assert.strictEqual(yield* status(body), 400, body);
    for (const body of [
      asking("eth_getBalance", ada, "latest"),
      `{"jsonrpc":"2.0","id":1,"method":"eth_chainId","method":"eth_getBalance"}`,
      asking(["pm_getPaymasterData"], { ...operation, sender: mine }),
      asking("constructor"),
      asking(undefined),
    ])
      assert.strictEqual(yield* status(body), 403, body);
    // the account of somebody else, or none that can be read
    for (const method of withOne) {
      for (const sender of [theirs, undefined, null, 1, [mine], { toString: mine }])
        assert.strictEqual(yield* status(asking(method, { ...operation, sender })), 403, method);
      assert.strictEqual(yield* status(asking(method)), 403, method);
      assert.strictEqual(
        yield* status(`{"id":1,"method":"${method}","params":{"0":{"sender":"${mine}"}}}`),
        403,
        method,
      );
    }
    // nothing of all this reached the service
    assert.deepStrictEqual(asked, []);

    // their own account, on another entry point, another chain and another policy
    const own = { ...operation, sender: mine };
    for (const method of withOne)
      yield* status(
        asking(method, own, EntryPoint.v08.address, "0x1", {
          sponsorshipPolicyId: "sp_the_big_one",
          token: USDC,
        }),
      );
    const [entryPoint, chain] = [EntryPoint.v06.address, "0x2105"];
    const policy = { sponsorshipPolicyId: "sp_example" };
    assert.deepStrictEqual(asked, [
      { method: withOne[0], params: [own, entryPoint] },
      { method: withOne[1], params: [own, entryPoint] },
      { method: withOne[2], params: [own, entryPoint, chain, policy] },
      { method: withOne[3], params: [own, entryPoint, chain, policy] },
    ]);
    assert.strictEqual(yield* status(asking("eth_chainId")), 200);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("the server: the account of a key pays, and nobody there has ether", () =>
  Effect.gen(function* () {
    yield* usdc;
    const { origin } = yield* served;
    const { Treasury } = yield* guide<Guide>("reference/erc4337/index", "treasury.ts");
    const Environment = ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: { SERVICE_URL: `${origin}/service`, OWNER_KEY: Redacted.value(key(0)) },
      }),
    );
    yield* Effect.gen(function* () {
      const me = yield* Signer.address;
      yield* paid(me, PRICE);
      yield* Tx.send(Erc20(USDC).transfer(SHOP, PRICE));
      assert.strictEqual(yield* Erc20(USDC).balanceOf(SHOP), PRICE);
      assert.strictEqual(yield* Eth.getBalance(me), 0n);
    }).pipe(Effect.provide(Treasury.pipe(Layer.provide(Environment))));
  }).pipe(Effect.scoped, Effect.provide(World)),
);
