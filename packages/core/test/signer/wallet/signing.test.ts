import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { keccak256, parseTransaction, serializeTransaction } from "viem";
import { Address, Hex } from "../../../src/index.ts";
import { accounts } from "../../crypto/keys.ts";
import * as fixtures from "../../crypto/typedData.fixtures.ts";
import {
  asked,
  bob,
  gives,
  HASH,
  node,
  on,
  over,
  paramsOf,
  refuses,
  submission,
  tagged,
  transfer,
  wallet,
} from "./scripted.ts";

const SIGNATURE = `0x${"5e".repeat(65)}`;
const [{ address: alice, viem }] = accounts as [(typeof accounts)[number]];
/** The accounts as a request has them: every address is written in EIP-55. */
const wire = { alice: Address.checksum(alice), bob: Address.checksum(bob) };

/** The rows every request the user answers shares. */
const rows = [
  [4001, "SignerRejected"],
  [4100, "SignerError Unauthorized"],
  [4900, "SignerError Disconnected"],
  [4901, "SignerError Disconnected"],
  [4902, "SignerError UnknownChain"],
  [-32603, "SignerError Unknown"],
] as const;

describe("Signer.wallet: signing a message", () => {
  it.effect("is personal_sign, the message first and the account second", () =>
    Effect.gen(function* () {
      const provider = wallet({ personal_sign: gives(SIGNATURE) });
      const signer = yield* over(provider);
      const message = Hex.fromUtf8("hello");
      assert.strictEqual(yield* signer.signMessage(alice, message), SIGNATURE);
      // no chain is asked: a message is for no chain
      assert.deepStrictEqual(provider.requests, [
        { method: "personal_sign", params: [message, wire.alice] },
      ]);
    }),
  );

  for (const [code, failure] of rows) {
    it.effect(`${code} is ${failure}`, () =>
      Effect.gen(function* () {
        const signer = yield* over(wallet({ personal_sign: refuses(code) }));
        const error = yield* Effect.flip(signer.signMessage(alice, "0x00"));
        assert.strictEqual(tagged(error), failure);
      }),
    );
  }
});

describe("Signer.wallet: signing typed data", () => {
  /** A wallet on `chainId` that signs typed data. */
  const signing = (chainId: number) => on(chainId, { eth_signTypedData_v4: gives(SIGNATURE) });

  it.effect("is eth_signTypedData_v4, with the data as JSON text", () =>
    Effect.gen(function* () {
      const { provider } = signing(1);
      const signer = yield* over(provider);
      assert.strictEqual(yield* signer.signTypedData(alice, fixtures.permit), SIGNATURE);
      const [[account, text]] = paramsOf(provider, "eth_signTypedData_v4") as [[string, string]];
      assert.strictEqual(account, wire.alice);
      assert.deepStrictEqual(JSON.parse(text), {
        domain: fixtures.permit.domain,
        primaryType: "Permit",
        types: {
          EIP712Domain: [
            { name: "name", type: "string" },
            { name: "version", type: "string" },
            { name: "chainId", type: "uint256" },
            { name: "verifyingContract", type: "address" },
          ],
          ...fixtures.permit.types,
        },
        message: {
          ...fixtures.permit.message,
          value: "1000000",
          nonce: "0",
          deadline: (2n ** 256n - 1n).toString(),
        },
      });
    }),
  );

  it.effect("writes every address of the data in EIP-55, in structs and in arrays", () =>
    Effect.gen(function* () {
      /** The data with every address in lowercase, as an `Address` is. */
      const lowered = (value: unknown): unknown => {
        if (typeof value === "string")
          return /^0x[0-9a-f]{40}$/i.test(value) ? value.toLowerCase() : value;
        if (Array.isArray(value)) return value.map(lowered);
        return typeof value === "object" && value !== null
          ? Object.fromEntries(Object.entries(value).map(([key, field]) => [key, lowered(field)]))
          : value;
      };
      const textOf = (data: unknown) =>
        Effect.gen(function* () {
          const { provider } = signing(1);
          const signer = yield* over(provider);
          yield* signer.signTypedData(alice, data as typeof fixtures.permit2Batch);
          const [[, text]] = paramsOf(provider, "eth_signTypedData_v4") as [[string, string]];
          return text;
        });
      for (const data of [fixtures.mail, fixtures.permit2Batch, fixtures.seaportOrder]) {
        const given = lowered(data);
        assert.notDeepEqual(given, data);
        // the text is the one of the data as the fixtures write it: checksummed
        assert.strictEqual(yield* textOf(given), yield* textOf(data));
      }
      const { domain, message } = JSON.parse(yield* textOf(lowered(fixtures.permit2Batch)));
      assert.strictEqual(domain.verifyingContract, "0x000000000022D473030F116dDEE9F6B43aC78BA3");
      assert.deepStrictEqual(
        message.details.map(({ token }: { readonly token: string }) => token),
        [
          "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
          "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        ],
      );
      assert.strictEqual(message.spender, "0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    }),
  );

  it.effect("asks the wallet nothing for data that has no digest", () =>
    Effect.gen(function* () {
      const { provider } = signing(1);
      const signer = yield* over(provider);
      const error = yield* Effect.flip(
        signer.signTypedData(alice, { ...fixtures.permit, primaryType: "Allowance" }),
      );
      assert.strictEqual(tagged(error), "SignerError Unknown");
      assert.strictEqual(
        error.message,
        "The typed data cannot be signed: The primary type Allowance is not declared",
      );
      assert.deepStrictEqual(provider.requests, []);
    }),
  );

  for (const [code, failure] of rows) {
    it.effect(`${code} is ${failure}`, () =>
      Effect.gen(function* () {
        const { provider } = on(1, { eth_signTypedData_v4: refuses(code) });
        const signer = yield* over(provider);
        const error = yield* Effect.flip(signer.signTypedData(alice, fixtures.mail));
        assert.strictEqual(tagged(error), failure);
      }),
    );
  }
});

describe("Signer.wallet: typed data whose domain names a chain", () => {
  const signing = (chainId: number) => on(chainId, { eth_signTypedData_v4: gives(SIGNATURE) });
  /** The permit of the fixtures, for the chain given as its domain writes it. */
  const permitOn = (chainId: unknown) => ({
    ...fixtures.permit,
    domain: { ...fixtures.permit.domain, chainId },
  });

  it.effect("is signed where the wallet is, when that is its chain", () =>
    Effect.gen(function* () {
      const { provider } = signing(1);
      const signer = yield* over(provider);
      yield* signer.signTypedData(alice, fixtures.permit);
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_signTypedData_v4"]);
    }),
  );

  it.effect("has the wallet brought to that chain first, as a transaction does", () =>
    Effect.gen(function* () {
      const { provider } = signing(10);
      const signer = yield* over(provider);
      assert.strictEqual(yield* signer.signTypedData(alice, fixtures.permit), SIGNATURE);
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_signTypedData_v4",
      ]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_switchEthereumChain"), [
        [{ chainId: "0x1" }],
      ]);
    }),
  );

  it.effect('fails with ChainMismatch under "fail", and nothing is signed', () =>
    Effect.gen(function* () {
      const { provider } = signing(10);
      const signer = yield* over(provider, { onWrongChain: "fail" });
      const error = yield* Effect.flip(signer.signTypedData(alice, fixtures.permit));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.deepStrictEqual(asked(provider), ["eth_chainId"]);
    }),
  );

  it.effect("fails as a switch fails: a refusal, a chain the wallet does not know", () =>
    Effect.gen(function* () {
      const refusing = (code: number) =>
        Effect.gen(function* () {
          const { provider } = on(10, {
            wallet_switchEthereumChain: refuses(code),
            eth_signTypedData_v4: gives(SIGNATURE),
          });
          const signer = yield* over(provider);
          const error = yield* Effect.flip(signer.signTypedData(alice, fixtures.permit));
          assert.notInclude(asked(provider), "eth_signTypedData_v4");
          return tagged(error);
        });
      assert.strictEqual(yield* refusing(4001), "SignerRejected");
      assert.strictEqual(yield* refusing(4902), "SignerError UnknownChain");
    }),
  );

  for (const written of [8453, 8453n, "8453", "0x2105"]) {
    it.effect(`reads the chain as the domain writes it: ${typeof written} ${written}`, () =>
      Effect.gen(function* () {
        const { provider } = signing(1);
        const signer = yield* over(provider);
        yield* signer.signTypedData(alice, permitOn(written));
        assert.deepStrictEqual(paramsOf(provider, "wallet_switchEthereumChain"), [
          [{ chainId: "0x2105" }],
        ]);
      }),
    );
  }

  it.effect("is for no chain when the domain names none: the wallet is not asked where it is", () =>
    Effect.gen(function* () {
      const { provider } = signing(10);
      const signer = yield* over(provider, { onWrongChain: "fail" });
      // a domain of a name and a salt
      yield* signer.signTypedData(alice, fixtures.everything);
      yield* signer.signTypedData(alice, permitOn(undefined));
      assert.deepStrictEqual(asked(provider), ["eth_signTypedData_v4", "eth_signTypedData_v4"]);
    }),
  );

  it.effect("waits its turn behind a signature for another chain", () =>
    Effect.gen(function* () {
      /** The chain the wallet was on when it was asked for each signature. */
      const signedOn: Array<readonly [string, number]> = [];
      const { provider, state } = on(1, {
        eth_sendTransaction: () =>
          Effect.sync(() => {
            signedOn.push(["transaction", state.chainId]);
            return HASH;
          }),
        eth_signTypedData_v4: () =>
          Effect.sync(() => {
            signedOn.push(["typed data", state.chainId]);
            return SIGNATURE;
          }),
      });
      const signer = yield* over(provider);
      yield* Effect.all(
        [
          signer.submit({ ...submission, chainId: 10 }),
          signer.signTypedData(alice, fixtures.permit),
          signer.submit({ ...submission, chainId: 10 }),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(signedOn, [
        ["transaction", 10],
        ["typed data", 1],
        ["transaction", 10],
      ]);
    }).pipe(node()),
  );
});

describe("Signer.wallet: signing a transaction", () => {
  /** A wallet on chain 1 that signs with the first test key, whatever it is asked. */
  const signing = (transaction: Parameters<typeof viem.signTransaction>[0]) =>
    wallet({
      eth_chainId: gives("0x1"),
      eth_signTransaction: () => Effect.promise(() => viem.signTransaction(transaction)),
    });

  /** The transaction of `transfer`: 1 wei to bob. */
  const eip1559 = {
    type: "eip1559",
    chainId: 1,
    nonce: 12,
    maxFeePerGas: 9n,
    to: bob,
    value: 1n,
  } as const;

  it.effect("is eth_signTransaction for the chain of the caller's transport", () =>
    Effect.gen(function* () {
      const provider = signing(eip1559);
      const signer = yield* over(provider);
      const signed = yield* signer.signTransaction(alice, transfer, { gas: 21_000n });
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_signTransaction"]);
      assert.deepStrictEqual(paramsOf(provider, "eth_signTransaction"), [
        [
          {
            from: wire.alice,
            to: wire.bob,
            data: "0x",
            value: "0x1",
            gas: "0x5208",
            chainId: "0x1",
          },
        ],
      ]);
      // what was signed is read back from its bytes
      const parsed = parseTransaction(signed.raw);
      assert.deepStrictEqual(signed, {
        raw: signed.raw,
        hash: keccak256(signed.raw),
        nonce: 12,
        from: alice,
        chainId: 1,
      });
      assert.strictEqual(parsed.nonce, 12);
    }).pipe(node(1)),
  );

  it.effect("has the wallet on that chain first, as a send does", () =>
    Effect.gen(function* () {
      const sign = {
        eth_signTransaction: () => Effect.promise(() => viem.signTransaction(eip1559)),
      };
      const { provider } = on(10, sign);
      const signer = yield* over(provider);
      yield* signer.signTransaction(alice, transfer, {});
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_signTransaction",
      ]);
      // and with "fail" it is not asked to sign
      const strict = yield* over(on(10, sign).provider, { onWrongChain: "fail" });
      const error = yield* Effect.flip(strict.signTransaction(alice, transfer, {}));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
    }).pipe(node(1)),
  );

  for (const code of [-32601, -32004, 4200]) {
    it.effect(`a wallet without the method (${code}) is TxUnsupported Signing`, () =>
      Effect.gen(function* () {
        const signer = yield* over(
          wallet({ eth_chainId: gives("0x1"), eth_signTransaction: refuses(code) }),
        );
        const error = yield* Effect.flip(signer.signTransaction(alice, transfer, {}));
        assert.strictEqual(tagged(error), "TxUnsupported Signing");
      }).pipe(node(1)),
    );
  }

  for (const [code, failure] of rows) {
    it.effect(`${code} is ${failure}`, () =>
      Effect.gen(function* () {
        const signer = yield* over(
          wallet({ eth_chainId: gives("0x1"), eth_signTransaction: refuses(code) }),
        );
        const error = yield* Effect.flip(signer.signTransaction(alice, transfer, {}));
        assert.strictEqual(tagged(error), failure);
      }).pipe(node(1)),
    );
  }

  it.effect("fails when the wallet signed for another chain than it was asked", () =>
    Effect.gen(function* () {
      const signer = yield* over(signing({ ...eip1559, chainId: 10 }));
      const error = yield* Effect.flip(signer.signTransaction(alice, transfer, {}));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.strictEqual(
        error.message,
        "The wallet signed a transaction for chain 10, and it was asked one for chain 1",
      );
    }).pipe(node(1)),
  );

  for (const [what, changed] of [
    ["address", { to: alice }],
    ["call, a deployment,", { to: undefined }],
    ["amount", { value: 2n }],
    ["data", { data: "0xa9059cbb" }],
  ] as const) {
    it.effect(`fails when the wallet signed another ${what} than it was asked`, () =>
      Effect.gen(function* () {
        for (const type of ["eip1559", "legacy"] as const) {
          const fee = type === "legacy" ? { gasPrice: 9n } : { maxFeePerGas: 9n };
          const { chainId, nonce, to, value } = eip1559;
          const signer = yield* over(
            signing({ type, chainId, nonce, to, value, ...fee, ...changed } as never),
          );
          const error = yield* Effect.flip(signer.signTransaction(alice, transfer, {}));
          assert.strictEqual(tagged(error), "SignerError Unknown");
          assert.strictEqual(
            error.message,
            "The wallet signed another call than it was asked: another address, amount or data",
          );
        }
      }).pipe(node(1)),
    );
  }

  it.effect("takes a deployment, and data asked for in uppercase", () =>
    Effect.gen(function* () {
      const data = "0x60FE" as Hex.Hex;
      const { type, chainId, nonce, maxFeePerGas } = eip1559;
      const made = { type, chainId, nonce, maxFeePerGas };
      const deploys = yield* over(signing({ ...made, data }));
      const creation = { to: undefined, data, value: 0n };
      assert.strictEqual((yield* deploys.signTransaction(alice, creation, {})).nonce, 12);
    }).pipe(node(1)),
  );

  it.effect("takes a legacy transaction signed for no chain as it is", () =>
    Effect.gen(function* () {
      const legacy = { type: "legacy", nonce: 3, gasPrice: 1n, to: bob, value: 1n } as const;
      const signer = yield* over(signing(legacy));
      const signed = yield* signer.signTransaction(alice, transfer, {});
      assert.strictEqual(signed.nonce, 3);
      assert.strictEqual(signed.chainId, 1);
    }).pipe(node(1)),
  );

  it.effect("fails when the wallet answers the transaction without its signature", () =>
    Effect.gen(function* () {
      const answer = serializeTransaction(eip1559);
      const signer = yield* over(
        wallet({ eth_chainId: gives("0x1"), eth_signTransaction: gives(answer) }),
      );
      const error = yield* Effect.flip(signer.signTransaction(alice, transfer, {}));
      assert.strictEqual(tagged(error), "SignerError Unknown");
      assert.strictEqual(
        error.message,
        "The wallet answered eth_signTransaction with a transaction that is not signed",
      );
    }).pipe(node(1)),
  );

  it.effect("fails when the wallet answers bytes that are no transaction", () =>
    Effect.gen(function* () {
      const signed = yield* Effect.promise(() => viem.signTransaction(eip1559));
      // the last is a signed transaction whose first digit is lost
      for (const answer of ["0x", "0xdeadbeef", "0x02c0", "0xabc", `0x${signed.slice(3)}`]) {
        const signer = yield* over(
          wallet({ eth_chainId: gives("0x1"), eth_signTransaction: gives(answer) }),
        );
        const error = yield* Effect.flip(signer.signTransaction(alice, transfer, {}));
        assert.strictEqual(tagged(error), "SignerError Unknown", answer);
      }
    }).pipe(node(1)),
  );
});
