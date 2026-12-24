import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { NodeServices } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, ManagedRuntime, Redacted, Result } from "effect";
import { FetchHttpClient } from "effect/http";
import { vi } from "vite-plus/test";
import { base } from "../../src/chains.ts";
import { fromV06 } from "../../src/erc4337/operation/forms.ts";
import {
  Bundler,
  EntryPoint,
  type Passkey,
  Paymaster,
  SmartAccount,
  type UserOperation,
} from "../../src/erc4337.ts";
import { Address, type Call, Hex, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth, PaymasterRpc, type Receipt } from "../../src/rpc.ts";
import type { V06 } from "../../src/rpc/shapes/bundler/UserOperation.ts";
import { AnvilNode, MockProvider, TestBundler, TestPasskey } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { page } from "../harness/browser.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { between, bob, funded, giving, hurried, key, setup } from "../erc4337/kit.ts";
import { sponsor } from "../erc4337/sponsor.ts";
import { sendNow } from "../tx/kit.ts";

// The programs of `guides/smart-accounts`, taken from the page: from an empty page to the deposit.
// What surrounds them is what a person has: a browser with a passkey, the server of the app with
// the route of the page, a service behind it that sends and pays, and Base. Here the service is
// `TestBundler` with a paymaster that signs, and Base is an anvil with its chain id, where a token
// and a vault are at the addresses the page names.

const GUIDE = "guides/smart-accounts";
const USDC = Address.makeUnsafe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
const VAULT = Address.makeUnsafe("0xc1256Ae5FF1cf2719D4937adb3bbCCab2E00A2Ca");

const Node = AnvilNode.layer({ args: ["--chain-id", String(base.id)] }).pipe(
  Layer.provide(NodeServices.layer),
);
const Base = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
    Transport.layer(base.pipe(Transport.http(httpUrl))),
  ),
).pipe(Layer.provideMerge(Node), Layer.provide(FetchHttpClient.layer));
const World = Layer.merge(TestBundler.layer(), TestPasskey.layer()).pipe(Layer.provideMerge(Base));

/** Puts a token and a vault over it where the page has them. */
const markets = Effect.gen(function* () {
  const { token } = yield* setup;
  yield* Anvil.setCode(USDC, yield* Eth.getCode(token));
  yield* Anvil.setCode(VAULT, yield* Eth.getCode(yield* deploy(VaultCode, USDC, 10n ** 9n)));
});

/** Gives somebody USDC, as whoever pays them does. */
const paid = Effect.fnUntraced(function* (to: Address.Address, amount: bigint) {
  const [from] = yield* Eth.accounts();
  yield* sendNow(from!, { to: USDC, data: Token.mint(to, amount) });
});

/** A service that sends and pays, for entry point 0.6: what answers a request. */
const service = Effect.gen(function* () {
  const { stub, pay } = yield* sponsor({ ...EntryPoint.v06, version: "0.6" });
  const bundler = yield* Bundler.Bundler;
  const joined = ({ paymaster, paymasterData }: Paymaster.Sponsorship) => ({
    paymasterAndData: Hex.concat(paymaster, paymasterData),
  });
  const payer = MockProvider.make([
    MockProvider.handler(PaymasterRpc.getPaymasterStubData, () => Effect.succeed(joined(stub))),
    MockProvider.handler(PaymasterRpc.getPaymasterData, (operation) =>
      Effect.map(
        pay(Result.getOrThrow(fromV06({ ...(operation as V06), signature: "0x" }))),
        joined,
      ),
    ),
  ]);
  return (method: string, params: ReadonlyArray<unknown>) =>
    method.startsWith("pm_")
      ? payer.request({ method, params })
      : Effect.runPromise(bundler.transport.request(method, params));
});

type Post = (request: Request) => Promise<Response>;

/** What the service was asked. */
interface Asked {
  readonly method: string;
  readonly params: ReadonlyArray<unknown>;
}

/**
 * A server on this machine, with the route of the app at `/api/gas` and the service at `/service`.
 * The service compresses its answers, as real ones do.
 */
const served = Effect.gen(function* () {
  const answer = yield* service;
  const asked: Array<Asked> = [];
  const routes: Record<string, Post> = {
    "/service": async (request) => {
      const { id, method, params } = (await request.json()) as Asked & { readonly id: number };
      asked.push({ method, params });
      const said = await answer(method, params).then(
        (result) => ({ result }),
        ({ code, message, data }) => ({ error: { code, message, data } }),
      );
      const body = gzipSync(JSON.stringify({ jsonrpc: "2.0", id, ...said }));
      return new Response(body, { headers: { "content-encoding": "gzip" } });
    },
  };
  const server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const body = Buffer.concat(chunks);
      const headers = new Headers(request.headers as Record<string, string>);
      const given = new Request(`http://localhost${request.url}`, {
        method: "POST",
        headers,
        body,
      });
      const answer = await routes[request.url!]!(given);
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    });
  });
  yield* Effect.acquireRelease(
    Effect.promise(() => new Promise<void>((done) => server.listen(0, "127.0.0.1", done))),
    () =>
      Effect.promise(() => {
        server.closeAllConnections();
        return new Promise((done) => server.close(done));
      }),
  );
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, asked, routes };
});

type Deposit = (
  usdc: Address.Address,
  vault: Address.Address,
  amount: bigint,
) => Effect.Effect<
  ReadonlyArray<Receipt.Receipt>,
  unknown,
  Signer.Signer | Signer.Sender | Transport.Transport
>;

/** What the files of the page export. */
interface Guide {
  readonly POST: Post;
  readonly deposit: Deposit;
  readonly signUp: (email: string) => Promise<Passkey.Credential>;
  readonly addressOf: (passkey: Passkey.Credential) => Promise<Address.Address>;
  readonly open: (passkey: Passkey.Credential) => {
    readonly deposit: (amount: bigint) => Promise<ReadonlyArray<Receipt.Receipt>>;
    readonly signOut: () => Promise<void>;
  };
  readonly outcome: (
    calls: ReadonlyArray<Call.Call<any, any>>,
  ) => Effect.Effect<string, never, Signer.Sender | Transport.Transport>;
  readonly Treasury: Layer.Layer<Signer.Signer | Signer.Sender | Transport.Transport, unknown>;
  readonly accountOf: (passkey: Passkey.Credential) => Layer.Layer<Visit, unknown>;
  readonly review: (
    passkey: Passkey.Credential,
    calls: ReadonlyArray<Call.Call<any, any>>,
  ) => Effect.Effect<
    { readonly operation: UserOperation.Unsigned; readonly most: bigint },
    unknown,
    Visit
  >;
  readonly confirm: (
    passkey: Passkey.Credential,
    operation: UserOperation.Unsigned,
  ) => Effect.Effect<void, unknown, Visit>;
  readonly follow: Effect.Effect<void, unknown, Visit>;
}

/** What a page of the guide runs with. */
type Visit =
  | Signer.Signer
  | Signer.Sender
  | Passkey.Passkey
  | Bundler.Bundler
  | Paymaster.Paymaster
  | Transport.Transport;

/** Files of the page, whose `base` is read from the anvil of the test. */
const guide = Effect.fnUntraced(function* (...names: ReadonlyArray<string>) {
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  return yield* programs<Guide>(
    GUIDE,
    names,
    `import * as Chain from "../../../src/chain/Chain.ts";
     import { base as real } from "../../../src/chains.ts";
     export const base = Chain.make({ ...real, rpc: { http: [${JSON.stringify(httpUrl)}] } });`,
  );
});

/** Sends a text to the route, and gives the status of its answer. */
const statusOf = (origin: string, body: string, headers: Record<string, string> = {}) =>
  Effect.promise(() =>
    fetch(`${origin}/api/gas`, { method: "POST", headers, body }).then(({ status }) => status),
  );

/** One request, as its text. */
const asking = (method: unknown, ...params: ReadonlyArray<unknown>) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });

it.live("the page: a person with a passkey and no ether deposits, twice at once", () =>
  Effect.gen(function* () {
    yield* markets;
    const { origin, asked, routes } = yield* served;
    const { dialogs } = yield* page(origin);
    const saved: Array<Passkey.Credential> = [];
    vi.stubGlobal("SERVICE_URL", `${origin}/service`);
    vi.stubGlobal("save", (passkey: Passkey.Credential) =>
      Effect.sync(() => void saved.push(passkey)),
    );
    const { POST, signUp, addressOf, open } = yield* guide(
      "gas.ts",
      "deposit.ts",
      "account.ts",
      "page.ts",
    );
    routes["/api/gas"] = POST;
    // the session of whoever signed up: the address of the passkey that was saved
    vi.stubGlobal("accountOfSession", async () => saved[0] && addressOf(saved[0]));

    const passkey = yield* Effect.promise(() => signUp("ada@example.com"));
    assert.deepStrictEqual(saved, [passkey]);
    const ada = yield* Effect.promise(() => addressOf(passkey));
    // the address is known, and nobody was asked for it
    assert.deepStrictEqual(asked, []);
    assert.strictEqual(yield* Eth.getCode(ada), "0x");

    yield* paid(ada, 3_000_000n);
    const app = open(passkey);
    yield* Effect.addFinalizer(() => Effect.promise(() => app.signOut()));
    const [[one], [two]] = yield* Effect.promise(() =>
      Promise.all([app.deposit(1_000_000n), app.deposit(2_000_000n)]),
    );
    assert.deepStrictEqual([one?.status, two?.status], ["success", "success"]);
    assert.strictEqual(yield* Vault(VAULT).balanceOf(ada), 3_000_000n);
    // each deposit was confirmed once, and Ada never had any ether
    assert.deepStrictEqual(dialogs, ["create", "get", "get"]);
    assert.strictEqual(yield* Eth.getBalance(ada), 0n);
    assert.strictEqual(asked.filter(({ method }) => method === "eth_sendUserOperation").length, 2);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("the steps: the cost before the passkey, and a page that is closed in the middle", () =>
  Effect.gen(function* () {
    yield* markets;
    const { origin, asked, routes } = yield* served;
    const { dialogs } = yield* page(origin);
    vi.stubGlobal("SERVICE_URL", `${origin}/service`);
    vi.stubGlobal("save", () => Effect.void);
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, text: string) => void kept.set(key, text),
      removeItem: (key: string) => void kept.delete(key),
    });
    const files = ["gas.ts", "deposit.ts", "account.ts", "page.ts", "review.ts", "kept.ts"];
    const { POST, signUp, addressOf, accountOf, review, confirm, follow } = yield* guide(...files);
    const passkey = yield* Effect.promise(() => signUp("ada@example.com"));
    const ada = yield* Effect.promise(() => addressOf(passkey));
    vi.stubGlobal("accountOfSession", async () => ada);
    yield* paid(ada, 9n);
    const calls = [Token(USDC).approve(VAULT, 3n), Vault(VAULT).deposit(3n, ada)];
    const sends = () => asked.filter(({ method }) => method === "eth_sendUserOperation").length;
    const visit = Effect.acquireRelease(
      Effect.sync(() => ManagedRuntime.make(accountOf(passkey))),
      (app) => Effect.promise(() => app.dispose()),
    );

    /** Deposits, and closes the page once the operation left: with or without the service having it. */
    const closed = Effect.fnUntraced(function* (isTaken: boolean) {
      const app = yield* visit;
      routes["/api/gas"] = POST;
      const { operation, most } = yield* Effect.promise(() =>
        app.runPromise(review(passkey, calls)),
      );
      assert.isAbove(Number(most), 0);
      yield* Effect.promise(
        () =>
          new Promise<void>((left) => {
            routes["/api/gas"] = async (request) => {
              const { method } = (await request.clone().json()) as Asked;
              if (method !== "eth_sendUserOperation") return POST(request);
              if (isTaken) await POST(request);
              left();
              return new Promise<never>(() => {}); // the page never hears of it
            };
            app.runFork(confirm(passkey, operation));
          }),
      );
      yield* Effect.promise(() => app.dispose());
      routes["/api/gas"] = POST;
    }, Effect.scoped);
    const back = Effect.scoped(
      Effect.flatMap(visit, (app) => Effect.promise(() => app.runPromise(follow))),
    );

    let deposited = 0n;
    for (const isTaken of [false, true]) {
      const before = dialogs.length;
      yield* closed(isTaken);
      assert.strictEqual(sends(), isTaken ? 2 : 0);
      assert.deepStrictEqual([...kept.keys()], [`signed:${ada}`]);
      if (isTaken) {
        // in its block before the page comes back: `TestBundler` sends one that is not a second time
        yield* Effect.repeat(Vault(VAULT).balanceOf(ada), { until: (held) => held > deposited });
      }
      yield* back;
      // it went through once, and the passkey was asked once
      deposited += 3n;
      assert.strictEqual(yield* Vault(VAULT).balanceOf(ada), deposited);
      assert.strictEqual(dialogs.length, before + 1);
      assert.strictEqual(kept.size, 0);
    }
    // nothing is kept: nothing is sent
    const before = sends();
    yield* back;
    assert.strictEqual(sends(), before);

    // two that were prepared together: the second is refused, and is not kept
    const app = yield* visit;
    const run = <A>(effect: Effect.Effect<A, unknown, Visit>) =>
      Effect.promise(() => app.runPromise(effect));
    const [one, two] = yield* run(
      Effect.all([review(passkey, calls), review(passkey, [Token(USDC).transfer(bob, 1n)])]),
    );
    yield* run(confirm(passkey, one.operation));
    const refused = yield* run(Effect.flip(confirm(passkey, two.operation)));
    assert.strictEqual((refused as { readonly _tag: string })._tag, "UserOperationRefused");
    assert.strictEqual(kept.size, 0);
    assert.strictEqual(yield* Token(USDC).balanceOf(bob), 0n);
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("the route: a thief gets nothing paid, signed in or not", () =>
  Effect.gen(function* () {
    yield* markets;
    const { origin, asked, routes } = yield* served;
    const ada = accounts[1]!.address;
    // as a page writes them
    const [mine, theirs] = [ada, accounts[2]!.address].map(Address.checksum);
    vi.stubGlobal("SERVICE_URL", `${origin}/service`);
    vi.stubGlobal("accountOfSession", async (request: Request) =>
      request.headers.get("authorization") === "ada" ? ada : undefined,
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
    const { POST } = yield* guide("gas.ts");
    routes["/api/gas"] = POST;
    const signedIn = { authorization: "ada" };

    // a stranger, with a key, an account, calls and a policy of their own
    const route = base.pipe(Transport.http(`${origin}/api/gas`));
    const Stranger = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
      Layer.provide([
        Signer.privateKey(key(3)),
        Paymaster.layer(route, { context: { sponsorshipPolicyId: "sp_the_big_one" } }),
        Bundler.layer(route),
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

it.live("the server: the account of a key deposits, and nobody there has ether", () =>
  Effect.gen(function* () {
    yield* markets;
    const { origin } = yield* served;
    const { deposit, Treasury } = yield* guide("deposit.ts", "treasury.ts");
    const Environment = ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: { SERVICE_URL: `${origin}/service`, OWNER_KEY: Redacted.value(key(0)) },
      }),
    );
    yield* Effect.gen(function* () {
      const me = yield* Signer.address;
      yield* paid(me, 5n);
      const receipts = yield* deposit(USDC, VAULT, 5n);
      assert.deepStrictEqual(
        receipts.map(({ status }) => status),
        ["success"],
      );
      assert.strictEqual(yield* Vault(VAULT).balanceOf(me), 5n);
      assert.strictEqual(yield* Eth.getBalance(me), 0n);
    }).pipe(Effect.provide(Treasury.pipe(Layer.provide(Environment))));
  }).pipe(Effect.scoped, Effect.provide(World)),
);

it.live("what a person is told: done, what is wrong, or that nobody knows", () =>
  Effect.gen(function* () {
    const { token } = yield* setup;
    const { outcome } = yield* guide("outcome.ts");
    const Mine = SmartAccount.signer(SmartAccount.coinbase()).pipe(
      Layer.provide(Signer.privateKey(key(0))),
    );
    const Lost = TestBundler.layer({ manual: true });
    const said = Effect.flatMap(Signer.address, (me) => outcome(giving(token, me)));
    const [poor, sent] = yield* Effect.all([said, Effect.andThen(funded, said)]).pipe(
      Effect.provide(Mine),
    );
    assert.match(poor, /^The account 0x[0-9a-f]{40} has 0 ETH on Base, and this operation needs/);
    assert.strictEqual(sent, "Done");
    // the bundler took it, and forgets it
    const forgetting = between(
      (request) => (method, params) =>
        method === "eth_getUserOperationByHash" ? Effect.succeed(null) : request(method, params),
    );
    const lost = yield* hurried(said).pipe(Effect.provide(Mine), forgetting, Effect.provide(Lost));
    assert.strictEqual(lost, "This may still go through. Look at your balance first.");
    assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
  }).pipe(Effect.scoped, Effect.provide(World)),
);
