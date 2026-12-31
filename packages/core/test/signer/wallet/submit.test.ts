import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { type Hex, RpcError, Signer, Tx } from "../../../src/index.ts";
import { first, sidecarOf } from "../../fixtures/blobs.ts";
import { drawing } from "../../harness/random.ts";
import { blobless, parsed } from "../parsed.ts";
import {
  alice,
  asked,
  bob,
  gives,
  HASH,
  node,
  over,
  paramsOf,
  refuses,
  submission,
  tagged,
  transfer,
  wallet,
  wire,
} from "./scripted.ts";

const approve = { to: bob, data: "0x095ea7b3" as Hex.Hex, value: 0n };
const several = { ...submission, calls: [approve, transfer] };

/** A wallet on chain 1 that takes transactions and batches. */
const willing = (more: Parameters<typeof wallet>[0] = {}) =>
  wallet({
    eth_chainId: gives("0x1"),
    eth_sendTransaction: gives(HASH),
    wallet_sendCalls: gives({ id: "0xba7c" }),
    ...more,
  });

describe("Signer.wallet: one call", () => {
  it.effect("is one eth_sendTransaction, and gives its hash", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const pending = yield* signer.submit(submission);
      assert.deepStrictEqual(pending, {
        _tag: "Transactions",
        hashes: [HASH],
        from: alice,
        chainId: 1,
      });
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_sendTransaction"]);
      // the wallet estimates gas and fees itself: nothing is sent that was not given
      assert.deepStrictEqual(paramsOf(provider, "eth_sendTransaction"), [
        [{ from: wire.alice, chainId: "0x1", to: wire.bob, data: "0x", value: "0x1" }],
      ]);
    }).pipe(node()),
  );

  it.effect("sends the fields that are set, and only those", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      yield* signer.submit({
        ...submission,
        fields: { nonce: 7, gas: 21_000n, maxFeePerGas: undefined, type: "eip1559" },
      });
      // a list has one set of fields per call
      yield* signer.submit({ ...submission, fields: [{ gasPrice: 5n }] });
      assert.deepStrictEqual(paramsOf(provider, "eth_sendTransaction"), [
        [
          {
            from: wire.alice,
            chainId: "0x1",
            to: wire.bob,
            data: "0x",
            value: "0x1",
            nonce: "0x7",
            gas: "0x5208",
            type: "0x2",
          },
        ],
        [
          {
            from: wire.alice,
            chainId: "0x1",
            to: wire.bob,
            data: "0x",
            value: "0x1",
            gasPrice: "0x5",
          },
        ],
      ]);
    }).pipe(node()),
  );

  it.effect("is asked nothing for an authorization: it would drop it, and say nothing", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const authorizationList = [
        { chainId: 1n, address: bob, nonce: 0n, yParity: 0, r: "0x01", s: "0x02" } as const,
      ];
      const authorize = () => Effect.die("never asked");
      for (const more of [
        { fields: { authorizationList } },
        // an empty one too: no chain takes it
        { fields: { authorizationList: [] } },
        { fields: [{ authorizationList }] },
        { fields: { type: "eip7702" } },
        { delegate: { address: bob, authorize } },
        { calls: [approve, transfer], fields: [{}, { authorizationList }] },
        { calls: [approve, transfer], delegate: { address: bob, authorize } },
      ]) {
        const refused = yield* Effect.flip(signer.submit({ ...submission, ...more }));
        assert.strictEqual(tagged(refused), "TxUnsupported Signing");
        assert.match(refused.message, /EIP-7702/);
      }
      const signed = yield* Effect.flip(
        signer.signTransaction(alice, transfer, { authorizationList }),
      );
      assert.strictEqual(tagged(signed), "TxUnsupported Signing");
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(node()),
  );

  it.effect("has no `to` when it deploys a contract", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const creation = { to: undefined, data: "0x6000" as Hex.Hex, value: 0n };
      yield* signer.submit({ ...submission, calls: [creation] });
      assert.deepStrictEqual(paramsOf(provider, "eth_sendTransaction"), [
        [{ from: wire.alice, chainId: "0x1", data: "0x6000", value: "0x0" }],
      ]);
    }).pipe(node()),
  );

  it.effect("goes in no batch when it deploys: the wallet is not asked", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const creation = { to: undefined, data: "0x6000" as Hex.Hex, value: 0n };
      const alone = { ...submission, calls: [creation] };
      const paid = { paymasterService: { url: "https://example.com" } };
      for (const request of [
        { ...submission, calls: [transfer, creation] },
        { ...submission, calls: [transfer, creation], atomic: false },
        { ...alone, capabilities: paid },
      ]) {
        const error = yield* Effect.flip(signer.submit(request));
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Creation");
      }
      assert.deepStrictEqual(asked(provider), []);
      // a capability it can do without is left out
      const optional = { paymasterService: { url: "https://example.com", optional: true } };
      const pending = yield* signer.submit({ ...alone, capabilities: optional });
      assert.strictEqual(pending._tag, "Transactions");
    }).pipe(node()),
  );

  it.effect("stays a transaction when the capabilities asked for are none", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const pending = yield* signer.submit({ ...submission, capabilities: {} });
      assert.strictEqual(pending._tag, "Transactions");
    }).pipe(node()),
  );
});

describe("Signer.wallet: one call of a contract account", () => {
  const contract = gives("0x6080604052");
  const batching = {
    wallet_getCapabilities: gives({ "0x1": { atomic: { status: "supported" } } }),
  };
  const handle = { _tag: "Handle", kind: "eip5792", id: "0xba7c", from: alice, chainId: 1 };

  it.effect("is a batch of one, which the wallet can say the transaction of", () =>
    Effect.gen(function* () {
      const provider = willing(batching);
      const signer = yield* over(provider);
      assert.deepStrictEqual(yield* signer.submit(submission), handle as Tx.Pending);
      assert.deepStrictEqual(asked(provider), [
        "wallet_getCapabilities",
        "eth_chainId",
        "wallet_sendCalls",
      ]);
      const [batch] = paramsOf(provider, "wallet_sendCalls").flat() as ReadonlyArray<any>;
      assert.strictEqual(batch.atomicRequired, true);
      assert.deepStrictEqual(batch.calls, [{ to: wire.bob, data: "0x", value: "0x1" }]);
    }).pipe(node(1, contract)),
  );

  it.effect("asks the node for its code once, and the wallet what it can do once", () => {
    const codes: Array<unknown> = [];
    return Effect.gen(function* () {
      const provider = willing(batching);
      const signer = yield* over(provider);
      yield* signer.submit(submission);
      yield* signer.submit(submission);
      assert.deepStrictEqual(codes, [[wire.alice, "latest"]]);
      assert.strictEqual(paramsOf(provider, "wallet_getCapabilities").length, 1);
      assert.strictEqual(paramsOf(provider, "wallet_sendCalls").length, 2);
    }).pipe(node(1, contract, codes));
  });

  it.effect("stays a transaction for a wallet that does not say it runs calls as one", () =>
    Effect.gen(function* () {
      const says = (status: string) => gives({ "0x1": { atomic: { status } } });
      for (const answer of [
        says("ready"),
        says("unsupported"),
        gives({}),
        refuses(-32601),
        refuses(4100),
      ]) {
        const provider = willing({ wallet_getCapabilities: answer });
        const signer = yield* over(provider);
        assert.strictEqual((yield* signer.submit(submission))._tag, "Transactions");
        assert.deepStrictEqual(paramsOf(provider, "wallet_sendCalls"), []);
      }
    }).pipe(node(1, contract)),
  );

  it.effect("is called no batch by what says that nobody knows how it ended", () =>
    Effect.gen(function* () {
      const signer = yield* over(
        willing({ ...batching, wallet_getCallsStatus: refuses(5730, "Unknown bundle id") }),
      );
      const pending = yield* signer.submit(submission);
      const sender = Effect.provideService(Signer.Sender, signer);
      const lost = yield* Effect.flip(Tx.wait(pending)).pipe(sender);
      assert.strictEqual(
        lost.message,
        "The signer cannot say where the send stands: The wallet does not know the send 0xba7c: it is not the wallet that took it, or it has forgotten it. It may still be mined: only the wallet that took it can say. It may have gone through, or still do: look in the wallet before you sign again",
      );
      const raised = yield* Effect.flip(Tx.speedUp(pending)).pipe(sender);
      assert.strictEqual(
        raised.message,
        "This pending has no nonce that this program can take: speed it up or cancel it in the wallet. `Tx.wait` follows it",
      );
    }).pipe(node(1, contract)),
  );

  it.effect("has no place for transaction fields, which its wallet decides", () =>
    Effect.gen(function* () {
      const provider = willing(batching);
      const signer = yield* over(provider);
      const failure = yield* Effect.flip(signer.submit({ ...submission, fields: { nonce: 7 } }));
      assert.strictEqual(tagged(failure), "TxUnsupported Signing");
      assert.include(failure.message, "The account is a contract");
      assert.include(failure.message, "nonce");
      // blobs are none of the fields of a transaction, and are said too
      const sidecar = yield* sidecarOf(first);
      const blobs = yield* Effect.flip(signer.submit({ ...submission, fields: { sidecar } }));
      assert.strictEqual(tagged(blobs), "TxUnsupported Signing");
      // several are refused in the same words: each would be, alone
      const calls = [submission.calls[0]!, submission.calls[0]!];
      for (const fields of [{ nonce: 7 }, [{}, { nonce: 7 }]]) {
        const all = yield* Effect.flip(signer.submit({ ...submission, calls, fields }));
        assert.strictEqual(tagged(all), "TxUnsupported Signing");
      }
      // nothing was signed, and no chain was switched
      assert.deepStrictEqual(asked(provider), ["wallet_getCapabilities"]);
      // a field left undefined is not set
      yield* signer.submit({ ...submission, fields: { nonce: undefined } });
    }).pipe(node(1, contract)),
  );
});

describe("Signer.wallet: one call of a key", () => {
  // An account MetaMask or Ambire upgraded: a key signs its transactions, whatever code it runs.
  const delegated = gives(`0xef0100${"63".repeat(20)}`);
  const down = () => Effect.fail(RpcError.fromWire({ code: -32000, message: "down" }));

  it.effect.each([
    ["with no code", gives("0x")],
    ["that delegated its code (EIP-7702)", delegated],
    ["whose node does not answer", down],
  ] as const)("%s: its wallet is asked nothing more than the transaction", ([, code]) =>
    Effect.gen(function* () {
      const provider = willing({
        wallet_getCapabilities: gives({ "0x1": { atomic: { status: "supported" } } }),
      });
      const signer = yield* over(provider);
      const pending = yield* signer.submit({ ...submission, fields: { nonce: 7 } });
      assert.strictEqual(pending._tag, "Transactions");
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_sendTransaction"]);
    }).pipe(node(1, code)),
  );

  it.effect("is asked for its transaction after 2 seconds, with a node that says nothing", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const sending = yield* Effect.forkChild(signer.submit(submission), {
        startImmediately: true,
      });
      yield* TestClock.adjust("1999 millis");
      assert.deepStrictEqual(asked(provider), []);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual((yield* Fiber.join(sending))._tag, "Transactions");
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_sendTransaction"]);
    }).pipe(node(1, () => Effect.never)),
  );

  it.effect("is asked for again at the next call: its first transaction may deploy it", () => {
    let code = "0x";
    return Effect.gen(function* () {
      const provider = willing({
        wallet_getCapabilities: gives({ "0x1": { atomic: { status: "supported" } } }),
      });
      const signer = yield* over(provider);
      assert.strictEqual((yield* signer.submit(submission))._tag, "Transactions");
      code = "0x6080604052";
      assert.strictEqual((yield* signer.submit(submission))._tag, "Handle");
    }).pipe(node(1, () => Effect.sync(() => code)));
  });
});

describe("Signer.wallet: several calls, or capabilities", () => {
  it.effect("are one wallet_sendCalls, all or nothing, and give a handle", () =>
    Effect.gen(function* () {
      const provider = willing({ wallet_sendCalls: ([{ id }]) => Effect.succeed({ id }) });
      const signer = yield* over(provider);
      const pending = yield* signer.submit({ ...several, id: "0xfeed" });
      assert.deepStrictEqual(pending, {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xfeed",
        from: alice,
        chainId: 1,
      });
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "wallet_sendCalls"]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_sendCalls"), [
        [
          {
            version: "2.0.0",
            id: "0xfeed",
            from: wire.alice,
            chainId: "0x1",
            atomicRequired: true,
            calls: [
              { to: wire.bob, data: "0x095ea7b3", value: "0x0" },
              { to: wire.bob, data: "0x", value: "0x1" },
            ],
          },
        ],
      ]);
    }).pipe(node()),
  );

  it.effect("are given a new random id when none is, and it is sent", () =>
    Effect.gen(function* () {
      const provider = willing({ wallet_sendCalls: ([{ id }]) => Effect.succeed({ id }) });
      const signer = yield* over(provider);
      const first = yield* signer.submit(several);
      const second = yield* signer.submit(several);
      const sent = paramsOf(provider, "wallet_sendCalls").map(([batch]: any) => batch.id);
      assert.deepStrictEqual(
        [first, second].map((pending) => pending._tag === "Handle" && pending.id),
        sent,
      );
      assert.match(sent[0], /^0x[0-9a-f]{64}$/);
      assert.notStrictEqual(sent[0], sent[1]);
      // from the source of a key, and not from the `Random` in context, whose next draw can be told
      const asked: Array<number> = [];
      const drawn = yield* signer.submit(several).pipe(drawing(new Uint8Array(32).fill(7), asked));
      assert.strictEqual(drawn._tag === "Handle" && drawn.id, `0x${"07".repeat(32)}`);
      assert.deepStrictEqual(asked, [32]);
    }).pipe(node()),
  );

  it.effect("take one call too, when it asks for capabilities", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const capabilities = {
        paymasterService: { url: "https://paymaster.example", optional: true },
      };
      const pending = yield* signer.submit({ ...submission, id: "0x01", capabilities });
      // the handle has the id the wallet answered: it is the one the wallet knows
      assert.deepStrictEqual(pending, {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xba7c",
        from: alice,
        chainId: 1,
      });
      assert.deepStrictEqual(paramsOf(provider, "wallet_sendCalls"), [
        [
          {
            version: "2.0.0",
            id: "0x01",
            from: wire.alice,
            chainId: "0x1",
            atomicRequired: true,
            calls: [{ to: wire.bob, data: "0x", value: "0x1" }],
            capabilities,
          },
        ],
      ]);
    }).pipe(node()),
  );

  it.effect("read the id of a wallet that answers it alone, as before version 2.0.0", () =>
    Effect.gen(function* () {
      const signer = yield* over(willing({ wallet_sendCalls: gives("0x0ld") }));
      const pending = yield* signer.submit(several);
      assert.strictEqual(pending._tag === "Handle" && pending.id, "0x0ld");
    }).pipe(node()),
  );

  it.effect("are refused before the wallet is asked when they need not be atomic", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit({ ...several, atomic: false }));
      assert.strictEqual(error._tag, "TxUnsupported");
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(node()),
  );

  it.effect("are refused before the wallet is asked when transaction fields are set", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const fields = [{ gas: undefined }, { nonce: 4 }];
      const error = yield* Effect.flip(signer.submit({ ...several, fields: fields }));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
      assert.include(error.message, "nonce");
      assert.deepStrictEqual(asked(provider), []);
      // fields that are all left to the wallet are no fields
      const pending = yield* signer.submit({ ...several, fields: { gas: undefined } });
      assert.strictEqual(pending._tag, "Handle");
    }).pipe(node()),
  );
});

describe("Signer.wallet: a transaction that was read, given whole as the fields", () => {
  it.effect("gives its fees and its nonce, and nothing of its own call", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      yield* signer.submit({ ...submission, fields: parsed });
      assert.deepStrictEqual(paramsOf(provider, "eth_sendTransaction"), [
        [
          {
            from: wire.alice,
            chainId: "0x1",
            to: wire.bob,
            data: "0x",
            value: "0x1",
            type: "0x2",
            nonce: "0x0",
            gas: "0xc350",
            maxFeePerGas: "0xb2d05e00",
            maxPriorityFeePerGas: "0x7",
            accessList: [],
          },
        ],
      ]);
    }).pipe(node()),
  );

  it.effect.each([
    ...blobless.map(([what, fields]) => [what, Effect.succeed(fields)] as const),
    ["with them", Effect.map(sidecarOf(first), (sidecar) => ({ sidecar }))] as const,
  ])("is refused when it carries blobs, %s, before the wallet is asked", ([, given]) =>
    Effect.gen(function* () {
      const fields: Tx.Fields = yield* given;
      const provider = willing();
      const signer = yield* over(provider);
      const refused = yield* Effect.all([
        Effect.flip(signer.submit({ ...submission, fields })),
        Effect.flip(signer.submit({ ...several, fields: [{}, fields] })),
        Effect.flip(signer.signTransaction(alice, transfer, fields)),
      ]);
      for (const error of refused) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
        assert.strictEqual(
          error.message,
          "A wallet takes no blobs from a program (EIP-4844): send them with a key",
        );
      }
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(node()),
  );
});

describe("Signer.wallet: a wallet took a batch, and says something else beside its id", () => {
  for (const [what, capabilities, hashes] of [
    ["a list", [], undefined],
    ["a text", "none", undefined],
    ["`null`", null, undefined],
    ["a number", 1, undefined],
    ["a list under `caip345`, as CAIP-345 has it", { caip345: [{ url: "wss://a.example" }] }],
    ["a text under `caip345`", { caip345: "eip155:1" }],
    ["`null` under `caip345`", { caip345: null }],
    ["a number under `caip345`", { caip345: 1 }],
    [
      "one it cannot read beside the transactions",
      { atomic: true, caip345: { caip2: "eip155:1", transactionHashes: [HASH] } },
      [HASH],
    ],
  ] as const) {
    it.effect(`${what}: the id is not lost`, () =>
      Effect.gen(function* () {
        const provider = willing({
          eth_accounts: gives([alice]),
          wallet_getCapabilities: gives({ "0x1": { atomic: { status: "supported" } } }),
          wallet_sendCalls: gives({ id: "0xba7c", capabilities }),
        });
        const pending = yield* Tx.submit([{ to: bob }, { to: alice }]).pipe(
          Effect.provide(Signer.wallet(provider)),
        );
        assert.deepStrictEqual(pending, {
          _tag: "Handle",
          kind: "eip5792",
          id: "0xba7c",
          ...(hashes !== undefined && { hashes }),
          from: alice,
          chainId: 1,
        });
      }).pipe(node()),
    );
  }
});

describe("Signer.wallet: the transactions a wallet names as it takes a batch", () => {
  const OTHER: Hex.Hex = `0x${"0d".repeat(32)}`;

  /** The handle of a batch on Base, whose answer has this under `caip345`. */
  const handleOf = (caip345: unknown) =>
    Effect.gen(function* () {
      const provider = willing({
        eth_chainId: gives("0x2105"),
        wallet_sendCalls: gives({
          id: "0xba7c",
          capabilities: { atomic: { status: "supported" }, caip345 },
        }),
      });
      const signer = yield* over(provider);
      return yield* signer.submit({ ...several, chainId: 8453 });
    }).pipe(node(8453));

  const handle: Tx.Handle = {
    _tag: "Handle",
    kind: "eip5792",
    id: "0xba7c",
    from: alice,
    chainId: 8453,
  };

  it.effect("are in the handle, as the wallet gave them", () =>
    Effect.gen(function* () {
      const transactionHashes = [OTHER, HASH];
      assert.deepStrictEqual(yield* handleOf({ caip2: "eip155:8453", transactionHashes }), {
        ...handle,
        hashes: [OTHER, HASH],
      });
      // said twice, it is one transaction
      assert.deepStrictEqual(
        yield* handleOf({ caip2: "eip155:8453", transactionHashes: [HASH, OTHER, HASH] }),
        { ...handle, hashes: [HASH, OTHER] },
      );
      // hashes compare with `===`: they are lowercase, however the wallet writes them
      const upper = `0x${"7E".repeat(32)}`;
      assert.deepStrictEqual(
        yield* handleOf({ caip2: "eip155:8453", transactionHashes: [upper] }),
        { ...handle, hashes: [HASH] },
      );
    }),
  );

  for (const [what, caip345] of [
    ["another chain", { caip2: "eip155:1", transactionHashes: [HASH] }],
    ["a chain that is of no EVM", { caip2: "solana:8453", transactionHashes: [HASH] }],
    ["no chain", { transactionHashes: [HASH] }],
    ["no transaction", { caip2: "eip155:8453", transactionHashes: [] }],
    ["something that is no hash", { caip2: "eip155:8453", transactionHashes: [HASH, "0x7e"] }],
    ["one hash that is not in a list", { caip2: "eip155:8453", transactionHashes: HASH }],
    ["a service of the wallet", { methods: [], url: "https://example.com" }],
  ] as const) {
    it.effect(`${what}: the handle has its id, and no hash`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* handleOf(caip345), handle);
      }),
    );
  }
});
/** The code of the wallet's answer that a failure of the signer holds. */
const codeOf = (error: unknown) =>
  error instanceof Signer.Error && error.cause?._tag === "RpcError" ? error.cause.code : undefined;

/** What a submission fails with: its tag, and its reason when it has one. */
const outcome = (
  script: Parameters<typeof wallet>[0],
  request: Parameters<Signer.Sender["Service"]["submit"]>[0],
) =>
  Effect.gen(function* () {
    const signer = yield* over(willing(script));
    const error = yield* Effect.flip(signer.submit({ ...request, id: "0xfeed" }));
    return {
      error,
      as: tagged(error),
      cause: codeOf(error._tag === "TxLost" ? error.cause : error),
    };
  }).pipe(node());

describe("Signer.wallet: what the wallet answers a submission with", () => {
  const shared = [
    [4001, "SignerRejected", undefined],
    [4100, "SignerError Unauthorized", 4100],
    [-32600, "SignerError Unknown", -32600],
    [-32602, "SignerError Unknown", -32602],
    [5000, "SignerRejected", undefined],
    // the wallet answered, and may have sent it before it did
    [-32700, "TxLost Unanswered", -32700],
    [4900, "TxLost Unanswered", 4900],
    [-32603, "TxLost Unanswered", -32603],
    [4901, "SignerError Disconnected", 4901],
    [-32000, "TxLost Unanswered", -32000],
  ] as const;

  for (const [code, failure, cause] of shared) {
    it.effect(`${code} to a transaction is ${failure}`, () =>
      Effect.gen(function* () {
        const failed = yield* outcome({ eth_sendTransaction: refuses(code) }, submission);
        assert.strictEqual(failed.as, failure);
        assert.strictEqual(failed.cause, cause);
      }),
    );
    it.effect(`${code} to a batch is ${failure}`, () =>
      Effect.gen(function* () {
        const failed = yield* outcome({ wallet_sendCalls: refuses(code) }, several);
        assert.strictEqual(failed.as, failure);
        assert.strictEqual(failed.cause, cause);
      }),
    );
  }

  for (const [code, failure] of [
    [4900, "SignerError Disconnected"],
    [-32603, "SignerError Unknown"],
  ] as const) {
    it.effect(`${code} that says it sent nothing is ${failure}`, () =>
      Effect.gen(function* () {
        const unsent = () => Effect.fail({ code, message: "closed", data: { sent: false } });
        for (const failed of [
          yield* outcome({ eth_sendTransaction: unsent }, submission),
          yield* outcome({ wallet_sendCalls: unsent }, several),
        ]) {
          assert.strictEqual(failed.as, failure);
          assert.strictEqual(failed.cause, code);
        }
      }),
    );
  }

  const ofBatches = [
    [-32601, "TxUnsupported Atomic"],
    [-32004, "TxUnsupported Atomic"],
    [4200, "TxUnsupported Atomic"],
    [5710, "TxUnsupported Atomic"],
    // a batch too large: the wallet does not take these calls as one
    [5740, "TxUnsupported Atomic"],
    [5760, "TxUnsupported Atomic"],
    [5700, "TxUnsupported Capability"],
    [5750, "TxUnsupported UpgradeRejected"],
  ] as const;

  for (const [code, failure] of ofBatches) {
    it.effect(`${code} to a batch is ${failure}`, () =>
      Effect.gen(function* () {
        const failed = yield* outcome({ wallet_sendCalls: refuses(code) }, several);
        assert.strictEqual(failed.as, failure);
      }),
    );
  }

  for (const [code, message, reason] of [
    [-32000, "insufficient funds for gas * price + value", "InsufficientFunds"],
    // Besu's code is the one of a method that is missing, which is a row of a batch
    [-32004, "Upfront gas cost exceeds account balance", "InsufficientFunds"],
    [-32000, "transaction underpriced", "FeeTooLow"],
    [-32000, "intrinsic gas too low", "GasTooLow"],
    [-32000, "replacement transaction underpriced", "ReplacementUnderpriced"],
    [-32603, "Request already pending for origin https://app.example", "RequestPending"],
  ] as const) {
    it.effect(`"${message}" to a batch is SignerError ${reason}`, () =>
      Effect.gen(function* () {
        const signer = yield* over(willing({ wallet_sendCalls: refuses(code, message) }));
        const error = yield* Effect.flip(signer.submit(several));
        assert.strictEqual(tagged(error), `SignerError ${reason}`);
        assert.include(error.message, message);
      }).pipe(node()),
    );
  }

  it.effect("a wallet with no wallet_sendCalls at all is TxUnsupported Atomic", () =>
    Effect.gen(function* () {
      // the mock answers 4200 to a method it has no handler for
      const signer = yield* over(wallet({ eth_chainId: gives("0x1") }));
      const error = yield* Effect.flip(signer.submit(several));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
    }).pipe(node()),
  );

  it.effect("a batch that deploys is TxUnsupported Creation, before the wallet is asked", () =>
    Effect.gen(function* () {
      const creation = { to: undefined, data: "0x6000" as Hex.Hex, value: 0n };
      const signer = yield* over(willing({ wallet_sendCalls: refuses(-32602) }));
      const error = yield* Effect.flip(
        signer.submit({ ...submission, calls: [approve, creation] }),
      );
      assert.strictEqual(tagged(error), "TxUnsupported Creation");
      assert.include(error.message, "Deploy.deterministic");
      assert.notInclude(error.message, "refused with");
      // the wallet does not say what it did not like in a batch it was asked
      assert.strictEqual(tagged(yield* Effect.flip(signer.submit(several))), "SignerError Unknown");
    }).pipe(node()),
  );

  it.effect("the rows of a batch are not those of a transaction", () =>
    Effect.gen(function* () {
      // a wallet that cannot send a transaction is not one that cannot batch
      const failed = yield* outcome({ eth_sendTransaction: refuses(4200) }, submission);
      assert.strictEqual(failed.as, "SignerError Unsupported");
      assert.strictEqual(failed.cause, 4200);
    }),
  );

  const creation = { to: undefined, data: "0x6000", value: 0n } as const;

  it.effect("4200 to a call that creates a contract is TxUnsupported Creation", () =>
    Effect.gen(function* () {
      const said = "the wallet's own words";
      const script = {
        eth_sendTransaction: refuses(4200, said),
      };
      const { as, error } = yield* outcome(script, { ...submission, calls: [creation] });
      assert.strictEqual(as, "TxUnsupported Creation");
      assert.isTrue(error.message.startsWith(said), error.message);
      assert.include(error.message, "may create no contract");
      assert.include(error.message, "Deploy.deterministic");
      // any other refusal is what it was
      const other = { eth_sendTransaction: refuses(-32000) };
      const node = yield* outcome(other, { ...submission, calls: [creation] });
      assert.strictEqual(node.as, "TxLost Unanswered");
    }),
  );

  it.effect("4200 to a transaction with fields set is TxUnsupported Signing", () =>
    Effect.gen(function* () {
      const script = { eth_sendTransaction: refuses(4200, "the wallet's own words") };
      const fields = { nonce: 4, gas: undefined };
      const failed = yield* outcome(script, { ...submission, fields });
      assert.strictEqual(failed.as, "TxUnsupported Signing");
      assert.isTrue(failed.error.message.startsWith("the wallet's own words"));
      assert.include(failed.error.message, "may decide the fields of a transaction itself");
      assert.include(failed.error.message, "nonce is set");
      // fields that are all left to the wallet are no fields
      const unset = yield* outcome(script, { ...submission, fields: { gas: undefined } });
      assert.strictEqual(unset.as, "SignerError Unsupported");
      const other = yield* outcome(
        { eth_sendTransaction: refuses(-32000) },
        { ...submission, fields },
      );
      assert.strictEqual(other.as, "TxLost Unanswered");
    }),
  );

  interface Words {
    readonly code?: number;
    readonly message: string;
  }
  const wordsIn = (data: Words | { readonly cause: Words } | undefined) =>
    data && ("cause" in data ? data.cause : data).message;

  for (const [code, message, data, failure] of [
    [-32000, "User rejected the request.", undefined, "SignerRejected"],
    [-32603, "User denied transaction signature.", undefined, "SignerRejected"],
    [
      -32603,
      "Internal JSON-RPC error.",
      { code: -32000, message: "insufficient funds for gas * price + value" },
      "SignerError InsufficientFunds",
    ],
    [
      -32603,
      "Internal JSON-RPC error.",
      { code: -32000, message: "transaction underpriced" },
      "SignerError FeeTooLow",
    ],
    // a wallet with MetaMask's error package, `@metamask/rpc-errors` 6: its own words are lost
    [
      -32603,
      "Internal JSON-RPC error.",
      { cause: { message: "User denied transaction signature." } },
      "SignerRejected",
    ],
    [
      -32603,
      "Internal JSON-RPC error.",
      { cause: { message: "insufficient funds for gas * price + value" } },
      "SignerError InsufficientFunds",
    ],
    [-32000, "gas required exceeds allowance (0)", undefined, "SignerError Unknown"],
    [-32603, "cannot estimate gas; transaction may fail", undefined, "SignerError Unknown"],
    [-32000, "unknown account", undefined, "SignerError Unknown"],
    // it was sent, and it is in a block
    [-32603, `Transaction ${HASH} was mined and reverted`, undefined, "TxLost Unanswered"],
  ] as const) {
    it.effect(`"${wordsIn(data) ?? message}" (${code}) is ${failure}`, () =>
      Effect.gen(function* () {
        const refusing = () => Effect.fail({ code, message, ...(data && { data }) });
        for (const [method, request] of [
          ["eth_sendTransaction", submission],
          ["wallet_sendCalls", several],
        ] as const) {
          assert.strictEqual((yield* outcome({ [method]: refusing }, request)).as, failure);
        }
      }),
    );
  }

  it.effect("a wallet that did not clearly refuse a transaction holds nothing to wait for", () =>
    Effect.gen(function* () {
      const handle = { _tag: "Handle", kind: "eip5792", id: "0xfeed", from: alice, chainId: 1 };
      for (const [method, request, pending] of [
        ["eth_sendTransaction", submission, undefined],
        // a batch has the id it was given: the wallet may know it
        ["wallet_sendCalls", several, handle],
      ] as const) {
        for (const [code, message] of [
          [-32603, "Internal JSON-RPC error."],
          // the network has it: somebody sent it
          [-32000, "already known"],
          // its transaction may be the one that used the nonce
          [-32000, "nonce too low"],
        ] as const) {
          const { error } = yield* outcome({ [method]: refuses(code, message) }, request);
          assert.instanceOf(error, Tx.Lost);
          assert.strictEqual(error.reason._tag, "Unanswered");
          assert.deepStrictEqual(error.pending, pending as Tx.Pending | undefined);
          assert.deepStrictEqual(error.receipts, []);
          assert.instanceOf(error.cause, Signer.Error);
          assert.include(error.cause?.message, message);
        }
        // and one whose answer is no hash and no id
        const { error } = yield* outcome({ [method]: gives({ not: "an answer" }) }, request);
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual(error.pending, pending as Tx.Pending | undefined);
        assert.strictEqual((error.cause as Signer.Error).cause?._tag, "CodecError");
      }
    }),
  );

  it.effect("the id of a batch that no answer came for: the one that was picked", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const signer = yield* over(
        willing({
          wallet_sendCalls: ([{ id }]) => {
            asked.push(id);
            return Effect.fail({ code: -32603, message: "The popup was closed." });
          },
          wallet_getCallsStatus: ([id]) =>
            Effect.succeed({
              version: "2.0.0",
              id,
              chainId: "0x1",
              status: 100,
              atomic: true,
              receipts: [],
            }),
        }),
      );
      const lost = yield* Effect.flip(signer.submit(several));
      assert.instanceOf(lost, Tx.Lost);
      assert(lost.pending?._tag === "Handle");
      assert.deepStrictEqual([lost.pending.id], asked);
      // the wallet took it: it says so, and one period ends its words
      assert.deepStrictEqual(yield* signer.status(lost.pending), { _tag: "Pending" });
      assert.include(lost.message, `Nobody said how the send ${asked[0]} ended`);
      assert.include(lost.message, "The popup was closed. It may be in a block");
    }).pipe(node()),
  );

  it.effect("a revert the node of the wallet found first: nothing was sent", () =>
    Effect.gen(function* () {
      const data = "0x08c379a0" as Hex.Hex;
      const refusing = (error: { code: number; message: string; data?: Hex.Hex }) =>
        Effect.map(
          outcome({ eth_sendTransaction: () => Effect.fail(error) }, submission),
          ({ error }) => error,
        );
      const withData = yield* refusing({ code: 3, message: "execution reverted", data });
      assert(withData._tag === "EstimateReverted");
      assert.deepStrictEqual([withData.data, withData.cause], [data, undefined]);
      // in words alone: they are kept
      const inWords = yield* refusing({ code: 3, message: "execution reverted: the cap" });
      assert(inWords._tag === "EstimateReverted");
      assert.isUndefined(inWords.data);
      assert.include(inWords.cause?.message, "the cap");
    }),
  );

  it.effect("a revert of what it sent and saw mined: nobody is told that nothing was sent", () =>
    Effect.gen(function* () {
      const data = `0x08c379a0${"00".repeat(64)}` as Hex.Hex;
      const words = "Internal JSON-RPC error.";
      const evm = "VM Exception while processing transaction: reverted with reason 'cap'";
      // Hardhat mines it, then answers with its hash beside the data of the revert
      const hardhat = { message: "reverted with reason 'cap'", txHash: HASH, data };
      // ethers and viem, in a wallet made with them: once they have a receipt whose status is 0
      const ethers = "transaction execution reverted";
      const viem = `Transaction with hash "${HASH}" reverted.`;
      const itself: Record<string, unknown> = { message: "execution reverted" };
      itself["data"] = itself;
      const said = (message: string, data?: unknown) =>
        Effect.map(
          outcome(
            { eth_sendTransaction: () => Effect.fail({ code: -32603, message, data }) },
            submission,
          ),
          ({ error }) => error,
        );
      for (const [message, inner] of [
        [`Error: ${evm}`, hardhat],
        [words, { cause: hardhat }],
        // others name it so
        [evm, { transactionHash: HASH }],
        // Ganache, with `vmErrorsOnRPCResponse`
        [evm, { hash: HASH, programCounter: 1, result: data, reason: "cap", message: "revert" }],
        [ethers],
        [words, { cause: { message: ethers } }],
        [
          `${ethers} (action="sendTransaction", data=null, reason=null, transaction={ "data": "0x", "to": "${bob}" }, receipt={ "status": 0 }, code=CALL_EXCEPTION, version=6.13.0)`,
        ],
        [viem],
        [words, { cause: { message: viem } }],
        // web3.js, once it has the receipt
        ['Transaction has been reverted by the EVM:\n{"status":false}'],
      ] as const) {
        assert.strictEqual(tagged(yield* said(message, inner)), "TxLost Unanswered", message);
      }
      // found before anything was sent
      const custom = "0xe450d38c" as Hex.Hex;
      for (const [message, inner, held] of [
        // what ethers says when it estimates
        [
          `execution reverted: "cap" (action="estimateGas", data="${data}", reason="cap", transaction={ "data": "0x", "to": "${bob}" }, code=CALL_EXCEPTION, version=6.13.0)`,
          undefined,
          undefined,
        ],
        // the words of a contract: the timelock of Compound
        [
          "execution reverted: Timelock::executeTransaction: Transaction execution reverted.",
          data,
          data,
        ],
        // Ganache has no hash to give of an estimate
        [evm, { hash: "0x", result: data }, undefined],
        // the error of the node, where a wallet puts it
        [words, { originalError: { code: 3, message: "execution reverted", data } }, data],
        [words, { cause: { code: 3, message: "execution reverted", data: custom } }, custom],
        [words, { cause: { message: "execution reverted", data } }, data],
        ["execution reverted", itself, undefined],
      ] as const) {
        const error = yield* said(message, inner);
        assert(error._tag === "EstimateReverted", message);
        assert.strictEqual(error.data, held, message);
      }
    }),
  );

  it.effect("5720, a duplicate id, is not a failure: the handle of that id", () =>
    Effect.gen(function* () {
      const signer = yield* over(willing({ wallet_sendCalls: refuses(5720) }));
      assert.deepStrictEqual(yield* signer.submit({ ...several, id: "0xfeed" }), {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xfeed",
        from: alice,
        chainId: 1,
      });
    }).pipe(node()),
  );

  it.effect("every failure says what was asked and what the wallet said", () =>
    Effect.gen(function* () {
      const said = "the wallet's own words";
      const rejected = yield* outcome({ eth_sendTransaction: refuses(4001, said) }, submission);
      assert.strictEqual(rejected.error.message, "The user refused to send the transaction");
      const unknown = yield* outcome({ eth_sendTransaction: refuses(-32000, said) }, submission);
      assert.strictEqual(
        unknown.error.message,
        "The wallet did not say whether it sent this: look at its activity before you try again",
      );
      assert(unknown.error._tag === "TxLost");
      assert.strictEqual(
        unknown.error.cause?.message,
        `The wallet could not say whether it sent this: ${said}`,
      );
      const unsupported = yield* outcome({ wallet_sendCalls: refuses(5760, said) }, several);
      assert.strictEqual(
        unsupported.error.message,
        `The wallet does not take these calls as one batch (EIP-5792): ${said}`,
      );
    }),
  );
});

describe("Signer.wallet: a provider that misbehaves", () => {
  /** A provider whose every request ends as `request` says. */
  const provider = (request: () => Promise<unknown>) => ({
    request,
    on: () => {},
    removeListener: () => {},
  });

  const cases = {
    "rejects with what is no JSON-RPC error": () => Promise.reject(new Error("boom")),
    "throws instead of rejecting": () => {
      throw new Error("boom");
    },
  };

  for (const [name, request] of Object.entries(cases)) {
    it.effect(`one that ${name} is a SignerError, and nothing is thrown`, () =>
      Effect.gen(function* () {
        const signer = yield* over(provider(request));
        const error = yield* Effect.flip(signer.submit(submission));
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unknown");
        assert.include(error.message, "The wallet could not say which chain it is on");
        assert.strictEqual((yield* Effect.flip(signer.accounts)).reason._tag, "Unknown");
      }).pipe(node()),
    );
  }

  it.effect("one that answers what is not a result is a SignerError that holds the answer", () =>
    Effect.gen(function* () {
      const answer = { not: "a chain id" };
      const signer = yield* over(provider(() => Promise.resolve(answer)));
      const error = yield* Effect.flip(signer.submit(submission));
      assert.isTrue(error._tag === "SignerError" && error.reason._tag === "Unknown");
      assert.include(
        error.message,
        "The wallet answered eth_chainId in a shape that cannot be read",
      );
      const cause = error._tag === "SignerError" ? error.cause : undefined;
      assert.deepInclude(cause, { _tag: "CodecError", method: "eth_chainId", value: answer });
      assert.strictEqual((yield* Effect.flip(signer.accounts)).reason._tag, "Unknown");
    }).pipe(node()),
  );
});
