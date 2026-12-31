/** What a request asks, done with the signer of the program, and what the app is told of it. */
import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Exit, Layer, Logger, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { RpcError } from "@ethect/core/RpcError";
import * as Signer from "@ethect/core/Signer";
import { TransportError } from "@ethect/core/TransportError";
import * as Tx from "@ethect/core/Tx";
import { optimism } from "@ethect/core/chains";
import { alone } from "../../src/relay/locks.ts";
import { Wallet } from "../../src/wallet.ts";
import * as App from "../harness/app.ts";
import { memory } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";
import { block, hash, receipt, scripted } from "../harness/signing.ts";

const { alice, bob } = Phone;

/** A wallet that answers all that is asked, with a signer a test writes, and what is said around it. */
const answering = (
  script: Parameters<typeof scripted>[0],
  offer: Partial<Wallet.Offer> = {},
  around: <E, R>(wallet: Effect.Effect<void, E, R>) => Effect.Effect<void, E, R> = (wallet) =>
    wallet,
) =>
  Effect.gen(function* () {
    const reached = yield* Phone.reached(
      offer,
      Dapp.wishing([1, 8453], [...Wallet.methods, "wallet_watchAsset"]),
    );
    const { layer, submitted } = scripted(script);
    yield* Stream.runForEach(reached.wallet.requests, Wallet.answer).pipe(
      around,
      Effect.provide(Layer.merge(layer, Layer.succeed(Wallet.Wallet)(reached.wallet))),
      Effect.forkScoped,
    );
    const ask = (method: string, params: unknown, chain = 1) =>
      Effect.flatten(reached.app.ask(method, params, { chainId: `eip155:${chain}` }));
    return { ...reached, ask, submitted };
  });

const sent = (...hashes: ReadonlyArray<string>) =>
  Effect.succeed<Tx.Pending>({
    _tag: "Transactions",
    hashes: hashes.map(hash),
    from: alice,
    chainId: 1,
  });

const handle: Tx.Handle = { _tag: "Handle", kind: "erc4337", id: "0x01", from: alice, chainId: 1 };

describe("a payment that waits for another tab to send", () => {
  /** A wallet whose other tab sends for this account. */
  const behind = Effect.gen(function* () {
    const there = yield* Effect.flatMap(Effect.scope, Scope.fork);
    yield* Scope.provide(alone(`walletconnect/wallet/send/1/${alice.toLowerCase()}`), there);
    const { app, submitted } = yield* answering({ submit: () => sent("1") });
    /** The app waits a minute for the answer. */
    const ask = Effect.fnUntraced(function* (method: string, params: unknown) {
      const expiry = Math.floor((yield* Clock.currentTimeMillis) / 1000) + 60;
      return yield* app.ask(method, params, { expiry });
    });
    return { ask, submitted, release: Scope.close(there, Exit.void) };
  });
  const pay = { from: alice, to: bob, value: "0x5" };
  const both = { version: "2.0.0", from: alice, calls: [pay], id: "0x01", atomicRequired: false };

  it.effect("is sent once the other one was", () =>
    Effect.gen(function* () {
      const { ask, release, submitted } = yield* behind;
      const asking = yield* ask("eth_sendTransaction", [pay]);
      yield* settled;
      assert.lengthOf(submitted, 0);
      yield* release;
      assert.strictEqual(yield* asking, hash("1"));
    }),
  );

  it.effect("is not sent once its app stopped waiting, and the app hears so", () =>
    Effect.gen(function* () {
      const { ask, release, submitted } = yield* behind;
      for (const [method, params] of [
        ["eth_sendTransaction", pay],
        ["wallet_sendCalls", both],
      ] as const) {
        const asking = yield* ask(method, [params]);
        yield* settled;
        yield* TestClock.adjust("1 minute");
        const { code, data } = yield* Effect.flip(asking);
        assert.deepStrictEqual([code, data], [-32603, { sent: false }]);
      }
      yield* release;
      yield* settled;
      assert.lengthOf(submitted, 0);
    }),
  );
});

describe("what an app asks", () => {
  it.effect("of the session is answered from it", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({}, { accounts: [bob, alice] });
      const both = [
        "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      ];
      assert.deepStrictEqual(yield* ask("eth_accounts", []), both);
      assert.deepStrictEqual(yield* ask("eth_requestAccounts", undefined), both);
      assert.strictEqual(yield* ask("eth_chainId", [], 8453), "0x2105");
    }),
  );

  it.effect("is signed with the account it names", () =>
    Effect.gen(function* () {
      const signed: Array<unknown> = [];
      const { ask, submitted } = yield* answering(
        {
          signMessage: (account, message) =>
            Effect.sync(() => (signed.push([account, message]), "0x51" as const)),
          signTypedData: (account, { primaryType }) =>
            Effect.sync(() => (signed.push([account, primaryType]), "0x5162" as const)),
          signTransaction: (account, call, fields) =>
            Effect.sync(() => {
              signed.push([account, call, fields]);
              return { raw: "0x02", hash: hash("1"), nonce: 0, from: account, chainId: 1 };
            }),
        },
        { accounts: [alice, bob] },
      );
      assert.strictEqual(yield* ask("personal_sign", ["0x00", bob]), "0x51");
      const typed = { types: { A: [] }, primaryType: "A", domain: {}, message: {} };
      assert.strictEqual(yield* ask("eth_signTypedData_v4", [bob, typed]), "0x5162");
      const transaction = { from: bob, to: alice, gas: "0x1" };
      assert.strictEqual(yield* ask("eth_signTransaction", [transaction]), "0x02");
      const call = { to: alice, data: "0x", value: 0n };
      assert.deepStrictEqual(signed, [
        [bob, "0x00"],
        [bob, "A"],
        [bob, call, { gas: 1n }],
      ]);
      assert.deepStrictEqual(submitted, []);
    }),
  );

  it.effect("is sent on the chain it names, and the app has the hash", () =>
    Effect.gen(function* () {
      const { ask, submitted } = yield* answering({ submit: () => sent("1") });
      const transaction = { from: alice, to: bob, value: "0x5", gas: "0x2", nonce: "0x9" };
      assert.strictEqual(yield* ask("eth_sendTransaction", [transaction], 8453), hash("1"));
      assert.deepStrictEqual(submitted, [
        {
          calls: [{ to: bob, data: "0x", value: 5n }],
          atomic: true,
          from: alice,
          chainId: 8453,
          fields: { gas: 2n },
        },
      ]);
    }),
  );

  it.effect("of a method this wallet does not know is refused", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({}, { methods: [...Wallet.methods, "wallet_watchAsset"] });
      assert.strictEqual((yield* Effect.flip(ask("wallet_watchAsset", {}))).code, 4200);
    }),
  );

  it.effect("on a chain the wallet has no node for says so", () =>
    Effect.gen(function* () {
      const reached = yield* Phone.reached({ chains: [optimism] }, Dapp.wishing([10]));
      const asking = yield* reached.app.ask("personal_sign", ["0x00"], { chainId: "eip155:10" });
      const request = yield* Phone.next(reached.wallet.requests);
      yield* Wallet.answer(request).pipe(
        Effect.provide(scripted({}).layer),
        Effect.provideService(Wallet.Wallet, reached.wallet),
      );
      assert.strictEqual((yield* Effect.flip(asking)).code, 4901);
    }),
  );
});

describe("a signer that gives a handle", () => {
  it.effect("is waited for: the app is told the hash of the transaction", () =>
    Effect.gen(function* () {
      for (const [_tag, status] of [
        ["Included", "0x1"],
        // one that failed has a hash as well, and a receipt that says so
        ["Reverted", "0x0"],
      ] as const) {
        const { ask } = yield* answering({
          submit: () => Effect.succeed(handle),
          status: () => Effect.succeed({ _tag, hashes: [hash("7")] }),
          node: (method, [asked]) => {
            if (method === "eth_getTransactionReceipt") return receipt(asked, status);
            // its block is looked at before anything is said
            return method === "eth_getBlockByNumber" ? block : null;
          },
        });
        assert.strictEqual(yield* ask("eth_sendTransaction", [{ to: bob }]), hash("7"));
      }
    }),
  );

  it.effect("whose call failed in a transaction that did not is said to have failed", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed({ _tag: "Reverted", hashes: [hash("7")] }),
        node: (method, [asked]) => {
          if (method === "eth_getTransactionReceipt") return receipt(asked);
          return method === "eth_getBlockByNumber" ? block : null;
        },
      });
      const { code, message } = yield* Effect.flip(ask("eth_sendTransaction", [{ to: bob }]));
      assert.strictEqual(code, -32603);
      assert.include(message, hash("7"));
    }),
  );

  it.effect("and cannot say what came of it is no refusal", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed({ _tag: "Dropped" }),
      });
      const { code, message } = yield* Effect.flip(ask("eth_sendTransaction", [{ to: bob }]));
      assert.strictEqual(code, -32603);
      assert.include(message, "The wallet sent this");
    }),
  );
});

/** What the node of the wallet answers, with a word nobody else is to read. */
const ofNode = (code: number, message: string, _tag = "Unknown") =>
  new RpcError({ code, message: `${message} (marker)`, reason: { _tag } as RpcError["reason"] });

describe("a signer that does not do it", () => {
  const cases: ReadonlyArray<
    readonly [
      what: string,
      error: Effect.Error<ReturnType<Signer.Sender["Service"]["submit"]>>,
      code: number,
      isSure: boolean,
      told?: string,
    ]
  > = [
    ["the person refused", new Signer.Rejected({ message: "No" }), 4001, true],
    [
      "it cannot",
      new Tx.Unsupported({ reason: { _tag: "Signing" }, message: "It signs no such thing" }),
      4200,
      true,
    ],
    [
      "it has no such capability",
      new Tx.Unsupported({ reason: { _tag: "Capability" }, message: "It has none" }),
      5700,
      true,
    ],
    [
      "the person refused to upgrade the account",
      new Tx.Unsupported({ reason: { _tag: "UpgradeRejected" }, message: "Not upgraded" }),
      5750,
      true,
    ],
    [
      "the call reverts",
      new Signer.Estimate.Reverted({ call: 0, data: "0x08c379a0" }),
      3,
      true,
      "the call would revert",
    ],
    ...(
      [
        ["InsufficientFunds", "insufficient funds: the account cannot pay"],
        ["GasTooLow", "intrinsic gas too low"],
        ["FeeTooLow", "transaction underpriced"],
        ["ReplacementUnderpriced", "replacement transaction underpriced"],
      ] as const
    ).map(([reason, told]) => {
      const error = new Signer.Error({ reason: { _tag: reason }, message: "marker" });
      return [reason, error, -32000, true, told] as const;
    }),
    [
      "it has not this account",
      new Signer.Error({ reason: { _tag: "Unauthorized" }, message: "Not mine" }),
      4100,
      true,
    ],
    [
      "it is on another chain",
      new Signer.Error({ reason: { _tag: "ChainMismatch" }, message: "Elsewhere" }),
      4901,
      true,
    ],
    [
      "it does not know the chain",
      new Signer.Error({ reason: { _tag: "UnknownChain" }, message: "Which?" }),
      4901,
      true,
    ],
    [
      "gas costs more than its limit",
      new Signer.Error({
        reason: { _tag: "GasPriceTooHigh", gasPrice: 9n, maxGasPrice: 7n },
        message: "9 wei, marker",
      }),
      -32603,
      true,
      "The gas costs more than the wallet pays",
    ],
    [
      "all of it costs more than its limit",
      new Signer.Error({
        reason: { _tag: "FeeTooHigh", fee: 9n, maxFee: 7n },
        message: "9 wei, marker",
      }),
      -32603,
      true,
      "The gas costs more than the wallet pays",
    ],
    [
      "it was cut off",
      new Signer.Error({ reason: { _tag: "Disconnected" }, message: "Gone." }),
      -32603,
      true,
    ],
    ["the node is too busy", ofNode(-32005, "rate limit exceeded", "LimitExceeded"), -32603, true],
    ["the node took too long", ofNode(-32002, "request timed out"), -32603, true],
    ["the node broke", ofNode(-32603, "internal error", "InternalError"), -32603, true],
    ["the node timed out", ofNode(-32000, "context deadline exceeded"), -32603, true],
    ["the nonce is used, by this one maybe", ofNode(-32000, "nonce too low"), -32603, true],
    // a node that says the word of a person
    ["the node says 4001", ofNode(4001, "User rejected", "UserRejectedRequest"), -32603, true],
    ["the node says 5000", ofNode(5000, "User rejected"), -32603, true],
    [
      "it says nothing clear",
      new Signer.Error({ reason: { _tag: "Unknown" }, message: "?" }),
      -32603,
      true,
    ],
    [
      "the node is away",
      new TransportError({
        reason: { _tag: "ConnectionFailed" } as never,
        message: "https://rpc.example.com/v2/marker did not answer",
      }),
      -32603,
      true,
    ],
    // and here nobody knows whether it is out
    [
      "nobody said whether it was sent",
      new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [] }),
      -32603,
      false,
    ],
    [
      "its node did not say, and knows it by its hash",
      new Tx.Lost({
        reason: { _tag: "Unanswered" },
        receipts: [],
        pending: { _tag: "Transactions", hashes: [hash("1")], from: alice, chainId: 1 },
      }),
      -32603,
      false,
    ],
  ];
  for (const [what, error, code, isSure, told = ""] of cases) {
    it.effect(`since ${what}: ${code}${isSure ? "" : ", and it may be out"}`, () =>
      Effect.gen(function* () {
        const { ask } = yield* answering({ submit: () => Effect.fail(error) });
        for (const [method, params] of [
          ["eth_sendTransaction", [{ to: bob }]],
          ["wallet_sendCalls", [{ calls: [{ to: bob }] }]],
        ] as const) {
          const refusal = yield* Effect.flip(ask(method, params));
          assert.strictEqual(refusal.code, code);
          assert.strictEqual(refusal.message.includes("It may have been sent"), !isSure);
          assert.notInclude(refusal.message, "marker");
          assert.include(refusal.message, told);
          const unsent = isSure && code === -32603 ? { sent: false } : undefined;
          assert.deepStrictEqual(refusal.data, code === 3 ? "0x08c379a0" : unsent);
        }
      }),
    );
  }

  it.effect("while it only signs says nothing of a transaction", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        signMessage: () =>
          Effect.fail(
            new Signer.Error({
              reason: { _tag: "Unknown" },
              message: "no answer from https://rpc.example.com/marker",
            }),
          ),
      });
      const { code, message } = yield* Effect.flip(ask("personal_sign", ["0x00"]));
      assert.strictEqual(code, -32603);
      assert.strictEqual(message, "The wallet could not do this");
    }),
  );

  it.effect("has in the log what the signer said, without the address of the node", () =>
    Effect.gen(function* () {
      const logged: Array<string> = [];
      const logger = Logger.make(({ message }) => void logged.push(String(message)));
      const { app, wallet } = yield* Phone.reached();
      const why = "limited by https://rpc.example.com/v2/marker, try later";
      const { layer } = scripted({
        submit: () =>
          Effect.fail(
            new RpcError({
              code: -32005,
              reason: { _tag: "LimitExceeded" },
              message: why,
              data: undefined,
            }),
          ),
      });
      yield* app.ask("eth_sendTransaction", [{ to: bob }]);
      yield* Effect.flatMap(Phone.next(wallet.requests), (request) =>
        Effect.flip(Wallet.handle(request)),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(layer, Layer.succeed(Wallet.Wallet)(wallet), Logger.layer([logger])),
        ),
      );
      assert.lengthOf(logged, 1);
      assert.include(logged[0], "limited by (address) try later");
      assert.notInclude(logged[0], "marker");
    }),
  );
});

describe("a limit said around the wallet", () => {
  const pay = { from: alice, to: bob, value: "0x5" };
  /** Each way an app has a transaction signed. */
  const ways = [
    ["eth_sendTransaction", [pay]],
    ["eth_signTransaction", [pay]],
    ["wallet_sendCalls", [{ id: "mine", calls: [pay] }]],
  ] as const;
  const both = <A, E, R>(wallet: Effect.Effect<A, E, R>) =>
    wallet.pipe(Tx.maxGasPrice(7n), Tx.maxFee(9n));
  /** A signer of this kind under these maxima, and what it was given of them. */
  const under = Effect.fnUntraced(function* (
    capsFees?: Signer.Sender["Service"]["capsFees"],
    maxima: typeof both = both,
  ) {
    const given: Array<Tx.Maxima | undefined> = [];
    const { ask, session, wallet } = yield* answering(
      {
        submit: ({ maxGasPrice, maxFee }) => (
          given.push({
            ...(maxGasPrice !== undefined && { maxGasPrice }),
            ...(maxFee !== undefined && { maxFee }),
          }),
          sent("1")
        ),
        signTransaction: (from, _call, _fields, maxima) =>
          Effect.sync(() => {
            given.push(maxima);
            return { raw: "0x02", hash: hash("1"), nonce: 0, from, chainId: 1 };
          }),
        ...(capsFees && { capsFees }),
      },
      {},
      // what an app wants of its transaction is not said by the wallet
      (wallet) => wallet.pipe(maxima, Tx.from(bob), Tx.fields({ nonce: 3 })),
    );
    return { ask, given, batch: wallet.batches.get(session, "mine") };
  });

  it.effect("is given to a signer that picks its fees, whatever the app asks", () =>
    Effect.gen(function* () {
      const { ask, given } = yield* under((account) => Effect.succeed(account === alice));
      for (const [method, params] of ways) yield* ask(method, params);
      const all = { maxGasPrice: 7n, maxFee: 9n };
      assert.deepStrictEqual(given, [all, all, all]);
    }),
  );

  it.effect(
    "is not dropped by a signer that cannot keep it: it is not asked, and the log says why",
    () => {
      const logged: Array<string> = [];
      const logger = Logger.make(({ message }) => void logged.push(String(message)));
      return Effect.gen(function* () {
        for (const [capsFees, maxima, name] of [
          [undefined, both, "maxFee"],
          [() => Effect.succeed(false), both, "maxFee"],
          [undefined, Tx.maxFee(9n) as typeof both, "maxFee"],
          [undefined, Tx.maxGasPrice(7n) as typeof both, "maxGasPrice"],
        ] as const) {
          const { ask, batch, given } = yield* under(capsFees, maxima);
          for (const [method, params] of ways) {
            logged.length = 0;
            const refused = yield* Effect.flip(ask(method, params));
            assert.strictEqual(refused.code, 4200, method);
            assert.deepStrictEqual(logged, [
              `The app was told "${refused.message}". What the signer said: This signer works as a wallet does: it holds no \`${name}\`. Nothing was sent. Use a signer with a key, or no \`Tx.${name}\` around the wallet. One of your own says with \`capsFees\` that it holds both maxima`,
            ]);
          }
          assert.lengthOf(given, 0);
          // the app may ask for them again
          assert.isUndefined(yield* batch);
        }
      }).pipe(Effect.provide(Logger.layer([logger])));
    },
  );
});

describe("several calls", () => {
  const calls = [{ to: bob }, { to: bob, value: "0x1" }];
  const node =
    (mined: Record<string, string>) =>
    (method: string, [asked]: readonly [string]): unknown => {
      const status = mined[asked];
      if (method === "eth_getBlockByNumber") return block;
      return method === "eth_getTransactionReceipt" && status !== undefined
        ? receipt(asked, status)
        : null;
    };

  it.effect("go as one when the signer can, and are followed by their id", () =>
    Effect.gen(function* () {
      let state: Tx.Handle.Status = { _tag: "Pending" };
      const { ask, submitted } = yield* answering({
        atomic: "ready",
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed(state),
        node: node({ [hash("7")]: "0x1" }),
      });
      const answer = yield* ask("wallet_sendCalls", [
        { id: "mine", atomicRequired: false, calls, capabilities: { x: { optional: true } } },
      ]);
      // the hashes are not known yet
      assert.deepStrictEqual(answer, { id: "mine" });
      assert.isTrue(submitted[0]!.atomic);
      // the id of an app is between it and this wallet
      assert.notProperty(submitted[0]!, "id");
      assert.deepStrictEqual(submitted[0]!.capabilities, { x: { optional: true } });
      const status = ask("wallet_getCallsStatus", ["mine"]);
      assert.deepStrictEqual(yield* status, {
        version: "2.0.0",
        id: "mine",
        chainId: "0x1",
        status: 100,
        atomic: true,
        receipts: [],
      });
      state = { _tag: "Included", hashes: [hash("7")] };
      const done: any = yield* status;
      assert.strictEqual(done.status, 200);
      assert.deepStrictEqual(done.receipts, [
        {
          logs: [
            {
              address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
              data: "0x",
              topics: [hash("a")],
            },
          ],
          status: "0x1",
          blockHash: hash("b"),
          blockNumber: "0x10",
          gasUsed: "0x5208",
          transactionHash: hash("7"),
        },
      ]);
      state = { _tag: "Reverted", hashes: [hash("7")] };
      assert.propertyVal(yield* status, "status", 500);
      state = { _tag: "Dropped" };
      assert.propertyVal(yield* status, "status", 400);
    }),
  );

  it.effect("of a smart account are told with its own logs, and as failed when they did", () =>
    Effect.gen(function* () {
      // its transaction is the one of a bundler: a success, with an operation of somebody else first
      let state: Tx.Handle.Status = { _tag: "Pending" };
      const mined = node({ [hash("7")]: "0x1" });
      const { ask } = yield* answering({
        atomic: "supported",
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed(state),
        node: (method, params) => {
          const answer: any = mined(method, params);
          if (method !== "eth_getTransactionReceipt") return answer;
          const logs = [bob, alice].map((address) => ({ ...answer.logs[0], address }));
          return { ...answer, logs };
        },
      });
      yield* ask("wallet_sendCalls", [{ id: "mine", atomicRequired: true, calls }]);
      const told = Effect.map(
        ask("wallet_getCallsStatus", ["mine"]),
        ({ status, receipts: [receipt] }: any) => [
          status,
          receipt.status,
          receipt.logs.map(({ address }: { readonly address: string }) => address.toLowerCase()),
        ],
      );
      const its = { hashes: [hash("7")], logs: { from: 1, to: 2 } };
      state = { _tag: "Included", ...its };
      assert.deepStrictEqual(yield* told, [200, "0x1", [alice]]);
      state = { _tag: "Reverted", data: "0x", ...its };
      assert.deepStrictEqual(yield* told, [500, "0x0", [alice]]);
    }),
  );

  /** What an app is told of calls whose place was taken in block 16, by a transaction in it. */
  const replaced = Effect.fnUntraced(function* () {
    const mined: Record<string, string> = {};
    const chain = { head: 0x10, seconds: 12, hash: hash("b") };
    const at = (number: number) => ({
      ...block,
      number: `0x${number.toString(16)}`,
      timestamp: `0x${(number * chain.seconds).toString(16)}`,
      hash: chain.hash,
    });
    const { ask } = yield* answering({
      atomic: "ready",
      submit: () => Effect.succeed(handle),
      status: () => Effect.succeed({ _tag: "Dropped", replacedBy: hash("8") }),
      node: (method, params) =>
        method === "eth_getBlockByNumber"
          ? at(params[0] === "latest" ? chain.head : Number(params[0]))
          : node(mined)(method, params),
    });
    yield* ask("wallet_sendCalls", [{ id: "mine", atomicRequired: true, calls }]);
    const status = Effect.map(
      ask("wallet_getCallsStatus", ["mine"]),
      (answer: any) => [answer.status, answer.receipts] as const,
    );
    return { mined, chain, status };
  });

  it.effect("are pending while the node builds the block of their receipt", () =>
    Effect.gen(function* () {
      let there: unknown = null;
      const mined = node({ [hash("7")]: "0x1" });
      const { ask } = yield* answering({
        atomic: "ready",
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed({ _tag: "Included", hashes: [hash("7")] }),
        node: (method, params) =>
          method === "eth_getBlockByNumber" ? there : mined(method, params),
      });
      yield* ask("wallet_sendCalls", [{ id: "mine", atomicRequired: true, calls }]);
      const status = Effect.map(
        ask("wallet_getCallsStatus", ["mine"]),
        (answer: any) => [answer.status, answer.receipts.length] as const,
      );
      assert.deepStrictEqual(yield* status, [100, 0]);
      // that block was made again, by another sequencer
      there = { ...block, hash: hash("c") };
      assert.deepStrictEqual(yield* status, [100, 0]);
      there = block;
      assert.deepStrictEqual(yield* status, [200, 1]);
    }),
  );

  it.effect("are over once what took their place is 10 blocks deep: a reorg may undo it", () =>
    Effect.gen(function* () {
      const { mined, chain, status } = yield* replaced();
      // the node of the wallet has not heard of it yet
      chain.head += 10;
      assert.deepStrictEqual(yield* status, [100, []]);
      mined[hash("8")] = "0x1";
      chain.head -= 1;
      assert.deepStrictEqual(yield* status, [100, []]);
      chain.head += 1;
      assert.deepStrictEqual(yield* status, [400, []]);
      // the receipt is of a block that the chain does not have any more
      chain.hash = hash("c");
      assert.deepStrictEqual(yield* status, [100, []]);
    }),
  );

  it.effect("are pending while the node answers with the receipt of another transaction", () =>
    Effect.gen(function* () {
      const mined = node({ [hash("8")]: "0x1" });
      const answers = (state: Tx.Handle.Status) =>
        Effect.gen(function* () {
          const { ask } = yield* answering({
            atomic: "ready",
            submit: () => Effect.succeed(handle),
            status: () => Effect.succeed(state),
            node: (method, params) =>
              method === "eth_getBlockByNumber" && params[0] === "latest"
                ? { ...block, number: "0x40", timestamp: "0xffff" }
                : mined(method, method === "eth_getTransactionReceipt" ? [hash("8")] : params),
          });
          yield* ask("wallet_sendCalls", [{ id: "mine", atomicRequired: true, calls }]);
          return ((yield* ask("wallet_getCallsStatus", ["mine"])) as any).status;
        });
      assert.strictEqual(yield* answers({ _tag: "Included", hashes: [hash("7")] }), 100);
      // the same deep receipt is good for its own transaction
      assert.strictEqual(yield* answers({ _tag: "Dropped", replacedBy: hash("8") }), 400);
      assert.strictEqual(yield* answers({ _tag: "Dropped", replacedBy: hash("9") }), 100);
    }),
  );

  it.effect("and for 15 seconds: ten blocks may be less than that", () =>
    Effect.gen(function* () {
      const { mined, chain, status } = yield* replaced();
      mined[hash("8")] = "0x1";
      chain.seconds = 1;
      chain.head += 14;
      assert.deepStrictEqual(yield* status, [100, []]);
      chain.head += 1;
      assert.deepStrictEqual(yield* status, [400, []]);
    }),
  );

  it.effect("go one by one when the signer cannot and the app lets it", () =>
    Effect.gen(function* () {
      const mined: Record<string, string> = {};
      const { ask, submitted } = yield* answering({
        submit: () => sent("1", "2"),
        // the node of the chain it was sent on, and no other, knows of it
        node: (method, params, chainId) => (chainId === 1 ? node(mined)(method, params) : null),
      });
      const answer: any = yield* ask("wallet_sendCalls", [{ atomicRequired: false, calls }]);
      assert.isFalse(submitted[0]!.atomic);
      assert.match(answer.id, /^0x[0-9a-f]{64}$/);
      assert.deepStrictEqual(answer.capabilities, {
        caip345: { caip2: "eip155:1", transactionHashes: [hash("1"), hash("2")] },
      });
      const status = Effect.map(
        // asked from the other chain: the batch is where it was sent
        ask("wallet_getCallsStatus", [answer.id], 8453),
        (answer: any) => [answer.status, answer.receipts.length, answer.atomic],
      );
      mined[hash("1")] = "0x1";
      assert.deepStrictEqual(yield* status, [100, 0, false]);
      mined[hash("2")] = "0x0";
      assert.deepStrictEqual(yield* status, [600, 2, false]);
      mined[hash("2")] = "0x1";
      assert.deepStrictEqual(yield* status, [200, 2, false]);
      Object.assign(mined, { [hash("1")]: "0x0", [hash("2")]: "0x0" });
      assert.deepStrictEqual(yield* status, [500, 2, false]);
    }),
  );

  it.effect("are all or nothing when the app requires it", () =>
    Effect.gen(function* () {
      const { ask, submitted } = yield* answering({
        submit: ({ atomic }) =>
          atomic
            ? Effect.fail(
                new Tx.Unsupported({ reason: { _tag: "Atomic" }, message: "One at a time" }),
              )
            : sent("1", "2"),
      });
      const refusal = yield* Effect.flip(ask("wallet_sendCalls", [{ calls }]));
      assert.strictEqual(refusal.code, 5760);
      assert.lengthOf(submitted, 1);
    }),
  );

  it.effect("of which some went out are no refusal, and never a success", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () =>
          Effect.fail(
            new Tx.Partial({
              sent: { _tag: "Transactions", hashes: [hash("1")], from: alice, chainId: 1 },
              receipts: [],
              failedAt: 1,
              cause: new Signer.Rejected({ message: "No" }),
            }),
          ),
        node: node({ [hash("1")]: "0x1" }),
      });
      // with no hash: an app that asks a node itself would take the first call for all of them
      const answer: any = yield* ask("wallet_sendCalls", [{ atomicRequired: false, calls }]);
      assert.deepStrictEqual(Object.keys(answer), ["id"]);
      assert.propertyVal(yield* ask("wallet_getCallsStatus", [answer.id]), "status", 600);
    }),
  );

  it.effect("are not said to be unsent when nobody can say where they stand", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () => Effect.succeed(handle),
        status: () =>
          Effect.fail(new Signer.Error({ reason: { _tag: "Disconnected" }, message: "Gone" })),
      });
      const { id }: any = yield* ask("wallet_sendCalls", [{ calls }]);
      const { code, data } = yield* Effect.flip(ask("wallet_getCallsStatus", [id]));
      assert.deepStrictEqual([code, data], [-32603, undefined]);
    }),
  );

  it.effect("are sent once under an id, and known to their session alone", () =>
    Effect.gen(function* () {
      const { ask, relay, session, store, wallet } = yield* answering({ submit: () => sent("1") });
      const batch = [{ id: "mine", calls: [{ to: bob }] }];
      yield* ask("wallet_sendCalls", batch);
      assert.strictEqual((yield* Effect.flip(ask("wallet_sendCalls", batch))).code, 5720);
      assert.strictEqual((yield* Effect.flip(ask("wallet_getCallsStatus", ["no"]))).code, 5730);
      assert.isDefined(yield* wallet.batches.get(session, "mine"));
      assert.isUndefined(yield* wallet.batches.get({ ...session, topic: "00" }, "mine"));
      // still there at the next start, and gone with the session
      yield* Effect.scoped(
        Effect.gen(function* () {
          const again = yield* Phone.open(relay, store);
          const [same] = yield* again.sessions;
          yield* TestClock.adjust("1 second");
          assert.isDefined(yield* again.batches.get(same!, "mine"));
        }),
      );
      yield* session.disconnect;
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/batch/")),
        [],
      );
    }),
  );
});

describe("the id of a batch", () => {
  const batch = (to: string) => [{ id: "1", calls: [{ to }, { to }], atomicRequired: true }];

  it.effect("is of one app: another one that takes it has its own calls sent", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const wallet = yield* Phone.open(relay, yield* App.store);
      // a wallet of its own (EIP-5792), which knows a batch by its id
      const held = new Map<string, unknown>();
      const provider = {
        request: ({ method, params }: { method: string; params?: any }) =>
          Promise.resolve().then(() => {
            if (method === "eth_accounts") return [alice];
            if (method === "eth_chainId") return "0x1";
            if (method === "wallet_getCapabilities") {
              return { "0x1": { atomic: { status: "supported" } } };
            }
            if (method === "wallet_sendCalls") {
              const [{ calls, id }] = params;
              if (held.has(id)) throw Object.assign(new Error("Duplicate"), { code: 5720 });
              held.set(id, calls);
              return { id };
            }
            throw Object.assign(new Error(method), { code: 4200 });
          }),
      };
      const nodes = scripted({}).layer;
      const layer = Layer.merge(nodes, Signer.wallet(provider as never));
      yield* Wallet.unattended({ chains: App.chains }).pipe(
        Effect.provide(Layer.merge(layer, Layer.succeed(Wallet.Wallet)(wallet))),
        Effect.forkScoped,
      );
      const joined = Effect.gen(function* () {
        const { settle, uri } = yield* Dapp.show(relay, Dapp.wishing([1], Wallet.methods));
        yield* wallet.pair(uri);
        return yield* settle();
      });
      const [one, two] = [yield* joined, yield* joined];
      const answers = [
        yield* Effect.flatten(one.ask("wallet_sendCalls", batch(alice))),
        yield* Effect.flatten(two.ask("wallet_sendCalls", batch(bob))),
      ];
      assert.deepStrictEqual(answers, [{ id: "1" }, { id: "1" }]);
      assert.deepStrictEqual(
        [...held.values()].map((calls: any) => calls[0].to.toLowerCase()),
        [alice, bob],
      );
    }),
  );

  it.effect("is known before the calls go out, and after a store that takes nothing", () =>
    Effect.gen(function* () {
      const { ask, close, relay, store, submitted } = yield* answering({
        submit: () => Effect.fail(new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [] })),
      });
      const { set } = store;
      const full = new KeyValueStore.KeyValueStoreError({ method: "set", message: "full" });
      Object.assign(store, {
        set: (name: string, text: string) =>
          name.includes("/batch/") ? Effect.fail(full) : set(name, text),
      });
      // nobody knows whether it is out: it is not sent again, and it is not denied
      const unclear = yield* Effect.flip(ask("wallet_sendCalls", batch(bob)));
      assert.strictEqual(unclear.code, -32603);
      const status = yield* Effect.flip(ask("wallet_getCallsStatus", ["1"]));
      assert.strictEqual(status.code, -32603);
      assert.include(status.message, "It may have been sent");
      assert.strictEqual((yield* Effect.flip(ask("wallet_sendCalls", batch(bob)))).code, 5720);
      assert.lengthOf(submitted, 1);

      Object.assign(store, { set });
      yield* Effect.flip(ask("wallet_sendCalls", [{ ...batch(bob)[0]!, id: "2" }]));
      yield* close;
      const again = yield* Phone.open(relay, store);
      const [session] = yield* again.sessions;
      const known = yield* again.batches.get(session!, "2");
      assert.deepStrictEqual(known, { id: "2", chainId: 1, atomic: true, whole: true });
    }),
  );

  it.effect("that cannot be read is no batch that nobody knows", () =>
    Effect.gen(function* () {
      const { ask, store } = yield* answering({ submit: () => sent("1") });
      const { get } = store;
      const broken = new KeyValueStore.KeyValueStoreError({ method: "get", message: "broken" });
      // as the request comes, and once it is answered
      for (const fails of [1, 2]) {
        let times = 0;
        Object.assign(store, {
          get: (name: string) =>
            Effect.suspend(() =>
              name.includes("/batch/") && ++times === fails ? Effect.fail(broken) : get(name),
            ),
        });
        const { code, message } = yield* Effect.flip(ask("wallet_getCallsStatus", ["1"]));
        assert.strictEqual(code, -32603, "another tab may have sent it");
        assert.include(message, "could not read what it kept of");
      }
    }),
  );

  it.effect("is free again when nothing went out, for certain", () =>
    Effect.gen(function* () {
      let says: ReturnType<Signer.Sender["Service"]["submit"]> = Effect.fail(
        new Signer.Rejected({ message: "No" }),
      );
      const { ask } = yield* answering({ submit: () => says });
      assert.strictEqual((yield* Effect.flip(ask("wallet_sendCalls", batch(bob)))).code, 4001);
      const { code, message } = yield* Effect.flip(ask("wallet_getCallsStatus", ["1"]));
      assert.deepStrictEqual(
        [code, message],
        [5730, "The wallet does not know a batch of this id"],
      );
      says = sent("1");
      assert.propertyVal(yield* ask("wallet_sendCalls", batch(bob)), "id", "1");
    }),
  );
});

describe("what a wallet can do", () => {
  it.effect("is said of the chains of the session", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        capabilities: (_account, chainId) =>
          Effect.succeed({
            atomic: chainId === 1 ? "supported" : "unsupported",
            unattended: true,
            all: { paymasterService: { supported: true } },
          }),
      });
      const one = { atomic: { status: "supported" }, paymasterService: { supported: true } };
      const other = { atomic: { status: "unsupported" }, paymasterService: { supported: true } };
      assert.deepStrictEqual(yield* ask("wallet_getCapabilities", [alice]), {
        "0x1": one,
        "0x2105": other,
      });
      assert.deepStrictEqual(yield* ask("wallet_getCapabilities", [alice, ["0x2105", "0xa"]]), {
        "0x2105": other,
      });
      assert.strictEqual((yield* Effect.flip(ask("wallet_getCapabilities", [bob]))).code, 4100);
    }),
  );
});
