import { assert, describe, it } from "@effect/vitest";
import { Effect, Random } from "effect";
import { type Hex, Signer, Tx } from "../../../src/index.ts";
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

/** The code of the wallet's answer that a failure of the signer holds. */
const codeOf = (error: unknown) =>
  error instanceof Signer.Error && error.cause?._tag === "RpcError" ? error.cause.code : undefined;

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
    [-32700, "TxLost unanswered", -32700],
    [4900, "TxLost unanswered", 4900],
    [-32603, "TxLost unanswered", -32603],
    [4901, "SignerError Disconnected", 4901],
    [-32000, "TxLost unanswered", -32000],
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
      assert.strictEqual(failed.as, "SignerError Unsupported");
      assert.strictEqual(failed.cause, 4200);
    }),
  );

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
    [-32000, "gas required exceeds allowance (0)", undefined, "SignerError Unknown"],
    [-32603, "cannot estimate gas; transaction may fail", undefined, "SignerError Unknown"],
    [-32000, "unknown account", undefined, "SignerError Unknown"],
    // it was sent, and it is in a block
    [-32603, `Transaction ${HASH} was mined and reverted`, undefined, "TxLost unanswered"],
  ] as const) {
    it.effect(`"${data?.message ?? message}" (${code}) is ${failure}`, () =>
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
          assert.strictEqual(error.reason, "unanswered");
          assert.deepStrictEqual(error.pending, pending as Tx.Pending | undefined);
          assert.deepStrictEqual(error.receipts, []);
          assert.instanceOf(error.cause, Signer.Error);
          assert.include(error.message, message);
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
      assert.deepStrictEqual(yield* signer.status(lost.pending), { _tag: "pending" });
      assert.include(lost.message, `Nobody said how the batch ${asked[0]} ended`);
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
        `The wallet did not say whether it sent this: The wallet could not send the transaction: ${said}. Look at its activity before you try again`,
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
