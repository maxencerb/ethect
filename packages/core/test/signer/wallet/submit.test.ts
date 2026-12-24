import { assert, describe, it } from "@effect/vitest";
import { Effect, Random } from "effect";
import type { Hex, Tx } from "../../../src/index.ts";
import { first, sidecarOf } from "../../fixtures/blobs.ts";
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
        [{ from: wire.alice, to: wire.bob, data: "0x", value: "0x1" }],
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
            to: wire.bob,
            data: "0x",
            value: "0x1",
            nonce: "0x7",
            gas: "0x5208",
            type: "0x2",
          },
        ],
        [{ from: wire.alice, to: wire.bob, data: "0x", value: "0x1", gasPrice: "0x5" }],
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
        assert.strictEqual(tagged(refused), "TxUnsupported signing");
        assert.match(refused.message, /EIP-7702/);
      }
      const signed = yield* Effect.flip(
        signer.signTransaction(alice, transfer, { authorizationList }),
      );
      assert.strictEqual(tagged(signed), "TxUnsupported signing");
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
        [{ from: wire.alice, data: "0x6000", value: "0x0" }],
      ]);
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
      // the id comes from the `Random` in context: a seed fixes it
      const seeded = (seed: string) =>
        Effect.map(signer.submit(several).pipe(Random.withSeed(seed)), (pending) =>
          pending._tag === "Handle" ? pending.id : undefined,
        );
      assert.strictEqual(yield* seeded("a seed"), yield* seeded("a seed"));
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
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "atomic");
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(node()),
  );

  it.effect("are refused before the wallet is asked when transaction fields are set", () =>
    Effect.gen(function* () {
      const provider = willing();
      const signer = yield* over(provider);
      const fields = [{ gas: undefined }, { nonce: 4 }];
      const error = yield* Effect.flip(signer.submit({ ...several, fields: fields }));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "atomic");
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
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "signing");
        assert.strictEqual(
          error.message,
          "A wallet takes no blobs from a program (EIP-4844): send them with a key",
        );
      }
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(node()),
  );
});

/** What a submission fails with: its tag, and its reason when it has one. */
const outcome = (
  script: Parameters<typeof wallet>[0],
  request: typeof submission | typeof several,
) =>
  Effect.gen(function* () {
    const signer = yield* over(willing(script));
    const error = yield* Effect.flip(signer.submit({ ...request, id: "0xfeed" }));
    return {
      error,
      as: tagged(error),
      cause:
        error._tag === "SignerError" && error.cause?._tag === "RpcError"
          ? error.cause.code
          : undefined,
    };
  }).pipe(node());

describe("Signer.wallet: what the wallet answers a submission with", () => {
  const shared = [
    [4001, "SignerRejected", undefined],
    [4100, "SignerError Unauthorized", 4100],
    [4900, "SignerError Disconnected", 4900],
    [4901, "SignerError Disconnected", 4901],
    [-32000, "SignerError Unknown", -32000],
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

  const ofBatches = [
    [-32601, "TxUnsupported atomic"],
    [-32004, "TxUnsupported atomic"],
    [4200, "TxUnsupported atomic"],
    [5710, "TxUnsupported atomic"],
    // a batch too large: the wallet does not take these calls as one
    [5740, "TxUnsupported atomic"],
    [5760, "TxUnsupported atomic"],
    [5700, "TxUnsupported capability"],
    [5750, "TxUnsupported upgradeRejected"],
  ] as const;

  for (const [code, failure] of ofBatches) {
    it.effect(`${code} to a batch is ${failure}`, () =>
      Effect.gen(function* () {
        const failed = yield* outcome({ wallet_sendCalls: refuses(code) }, several);
        assert.strictEqual(failed.as, failure);
      }),
    );
  }

  it.effect("a wallet with no wallet_sendCalls at all is TxUnsupported atomic", () =>
    Effect.gen(function* () {
      // the mock answers 4200 to a method it has no handler for
      const signer = yield* over(wallet({ eth_chainId: gives("0x1") }));
      const error = yield* Effect.flip(signer.submit(several));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "atomic");
    }).pipe(node()),
  );

  it.effect("the rows of a batch are not those of a transaction", () =>
    Effect.gen(function* () {
      // a wallet that cannot send a transaction is not one that cannot batch
      const failed = yield* outcome({ eth_sendTransaction: refuses(4200) }, submission);
      assert.strictEqual(failed.as, "SignerError Unknown");
      assert.strictEqual(failed.cause, 4200);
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
        `The wallet could not send the transaction: ${said}`,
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
        assert.strictEqual(error._tag === "SignerError" && error.reason, "Unknown");
        assert.include(error.message, "The wallet could not say which chain it is on");
        assert.strictEqual((yield* Effect.flip(signer.accounts)).reason, "Unknown");
      }).pipe(node()),
    );
  }

  it.effect("one that answers what is not a result is a SignerError that holds the answer", () =>
    Effect.gen(function* () {
      const answer = { not: "a chain id" };
      const signer = yield* over(provider(() => Promise.resolve(answer)));
      const error = yield* Effect.flip(signer.submit(submission));
      assert.isTrue(error._tag === "SignerError" && error.reason === "Unknown");
      assert.include(
        error.message,
        "The wallet answered eth_chainId in a shape that cannot be read",
      );
      const cause = error._tag === "SignerError" ? error.cause : undefined;
      assert.deepInclude(cause, { _tag: "CodecError", method: "eth_chainId", value: answer });
      assert.strictEqual((yield* Effect.flip(signer.accounts)).reason, "Unknown");
    }).pipe(node()),
  );
});
