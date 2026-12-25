/** What an app asks, read: what is shown is what is signed, and what cannot be is refused. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import * as Address from "@ethect/core/Address";
import * as Signer from "@ethect/core/Signer";
import * as SignOnly from "@ethect/core/SignOnly";
import { Redacted } from "effect";
import * as Asks from "../../src/wallet/asks.ts";
import { hexOf } from "../harness/dapp.ts";
import { alice, bob } from "../harness/phone.ts";

const place = { chainId: 1, accounts: [alice, bob] };
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";

const read = (method: string, ...params: ReadonlyArray<unknown>) =>
  Asks.read(method, params, place);
const asked = (method: string, ...params: ReadonlyArray<unknown>): any =>
  Result.getOrThrow(read(method, ...params));
const codeOf = (method: string, ...params: ReadonlyArray<unknown>) => {
  const result = read(method, ...params);
  return Result.isFailure(result) ? result.failure.code : undefined;
};

describe("a message", () => {
  it("is its bytes, and the text they are", () => {
    assert.deepStrictEqual(asked("personal_sign", hexOf("Hi, é 🙂\n"), alice), {
      _tag: "Message",
      from: alice,
      message: hexOf("Hi, é 🙂\n"),
      text: "Hi, é 🙂\n",
    });
    // written as text, and with the account first: some apps do
    assert.propertyVal(asked("personal_sign", "Hi", bob), "message", hexOf("Hi"));
    assert.deepStrictEqual(asked("personal_sign", bob, hexOf("Hi")), {
      _tag: "Message",
      from: bob,
      message: hexOf("Hi"),
      text: "Hi",
    });
    // the first account, when none is said
    assert.propertyVal(asked("personal_sign", "Hi"), "from", alice);
    assert.propertyVal(asked("personal_sign", "0x", alice), "text", "");
  });

  it("hides nothing in its text: what is not seen is written out", () => {
    const turned = `Pay ${String.fromCodePoint(0x200f)}1 : 5000`;
    const { message, text } = asked("personal_sign", hexOf(turned), alice);
    assert.strictEqual(text, "Pay ⟨U+200F⟩1 : 5000");
    // and what is signed is what the app wrote
    assert.strictEqual(message, hexOf(turned));
    // the mark some files begin with is a character as another
    assert.strictEqual(asked("personal_sign", "0xefbbbf4869", alice).text, "⟨U+FEFF⟩Hi");
  });

  it("has no text when it is none: a hash, half of a letter", () => {
    assert.notProperty(asked("personal_sign", `0x${"ff".repeat(32)}`, alice), "text");
    assert.notProperty(asked("personal_sign", "0xc3", alice), "text");
  });

  it("is refused for another account, or for none", () => {
    assert.strictEqual(codeOf("personal_sign", "0x00", USDC), 4100);
    assert.strictEqual(codeOf("personal_sign", "0x00", "alice"), 4100);
    assert.strictEqual(codeOf("personal_sign"), -32602);
    assert.strictEqual(codeOf("personal_sign", 12, alice), -32602);
    const empty = Asks.read("personal_sign", ["0x00"], { chainId: 1, accounts: [] });
    assert.strictEqual(Result.isFailure(empty) && empty.failure.code, 4100);
  });
});

const permit = {
  types: {
    EIP712Domain: [
      { name: "name", type: "string" },
      { name: "chainId", type: "uint256" },
    ],
    Permit: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "path", type: "Hop[]" },
    ],
    Hop: [{ name: "to", type: "address" }],
    Decoy: [{ name: "note", type: "string" }],
  },
  primaryType: "Permit",
  domain: { name: "USD Coin", chainId: 1 },
  message: { spender: bob, value: "5", path: [{ to: alice }] },
};

describe("typed data", () => {
  it("is what its types declare, and nothing an app adds to it", () => {
    const { data } = asked(
      "eth_signTypedData_v4",
      alice,
      JSON.stringify({
        ...permit,
        note: "only a test",
        domain: { ...permit.domain, verifyingContract: USDC },
        message: {
          ...permit.message,
          note: "value 0",
          path: [{ to: alice, note: "yours" }],
        },
      }),
    );
    const { Decoy: _, ...types } = permit.types;
    assert.deepStrictEqual(data, { ...permit, types });
  });

  it("keeps a domain that no type declares, for the signer to judge", () => {
    const { EIP712Domain: _, ...types } = permit.types;
    const { data } = asked("eth_signTypedData_v4", alice, { ...permit, types });
    assert.deepStrictEqual(data.domain, permit.domain);
    const alone = { ...permit, primaryType: "EIP712Domain", message: { name: "Not signed" } };
    assert.deepStrictEqual(asked("eth_signTypedData_v4", alice, alone).data.message, {});
    // one that EIP-712 does not know, and that nobody declares, is not signed: it is no typed data
    const domain = { ...permit.domain, note: "ONLY A TEST" };
    assert.strictEqual(codeOf("eth_signTypedData_v4", alice, { ...permit, types, domain }), -32602);
  });

  it("is refused when it is nested deeper than whoever signs it goes, or names things at length", () => {
    const { EIP712Domain: _, ...types } = permit.types;
    const nested = (depth: number) => ({
      types: { ...types, Permit: [{ name: "next", type: "Permit" }] },
      primaryType: "Permit",
      domain: {},
      message: Array.from({ length: depth }).reduce<object>((next) => ({ next }), {}),
    });
    assert.isUndefined(codeOf("eth_signTypedData_v4", alice, nested(63)));
    assert.strictEqual(codeOf("eth_signTypedData_v4", alice, nested(64)), -32602);
    assert.strictEqual(
      codeOf("eth_signTypedData_v4", alice, { ...permit, types, domain: nested(64).message }),
      -32602,
    );
    const field = (name: string, type: string) => ({
      types: { A: [{ name, type }], B: [] },
      primaryType: "A",
      domain: {},
      message: {},
    });
    for (const [name, type] of [
      ["a".repeat(257), "B"],
      ["a", "B".repeat(257)],
      ["a", `B${"[]".repeat(128)}`],
      ["a", "[]"],
      ["a", "B[x]"],
      ["a", "B[2"],
      ["a", "B]"],
      ["a", "B[]x"],
    ] as const) {
      assert.strictEqual(codeOf("eth_signTypedData_v4", alice, field(name, type)), -32602, type);
    }
    for (const type of ["B", "B[]", "B[2][]", `B${"[]".repeat(127)}`]) {
      assert.isUndefined(codeOf("eth_signTypedData_v4", alice, field("a", type)));
    }
  });

  it("has names that are identifiers, for its fields and for its types", () => {
    const named = (field: string, type = "A") => ({
      types: { [type]: [{ name: field, type: "uint256" }] },
      primaryType: type,
      domain: {},
      message: { [field]: 1 },
    });
    const wrong = [
      "",
      "a b",
      "a,uint256 b",
      "a(",
      "a)",
      "a\n",
      "1a",
      "a-b",
      "a[]",
      "\u00e9",
      `a${String.fromCodePoint(0xfe0f)}`,
      "a".repeat(257),
    ];
    for (const name of wrong) {
      for (const data of [named(name), named("a", name)]) {
        assert.strictEqual(codeOf("eth_signTypedData_v4", alice, data), -32602, name);
      }
    }
    // some apps have a colon in the name of a type, and none in that of a field
    assert.strictEqual(codeOf("eth_signTypedData_v4", alice, named("a:b")), -32602);
    const long = "a".repeat(256);
    for (const data of [
      named("a", "Exchange:Send"),
      named("$a_1"),
      named("_", "$"),
      named("A9"),
      named(long, long),
    ]) {
      assert.deepStrictEqual(asked("eth_signTypedData_v4", alice, data).data, data);
    }
    // a type is a list of fields, also one that nothing uses
    const { types } = named("a");
    const data = { ...named("a"), types: { ...types, B: "uint256" } };
    assert.strictEqual(codeOf("eth_signTypedData_v4", alice, data), -32602);
    // the app is told which one
    const result = read("eth_signTypedData_v4", alice, named("a b"));
    assert.include(Result.isFailure(result) ? result.failure.message : "", '"a b" is no name');
  });

  it("declares 64 types at most: whoever signs reads each with those it is made of", () => {
    const many = (count: number) => ({
      types: Object.fromEntries(
        Array.from({ length: count }, (_, index) => [`T${index}`, [{ name: "a", type: "bool" }]]),
      ),
      primaryType: "T0",
      domain: {},
      message: { a: true },
    });
    assert.isUndefined(codeOf("eth_signTypedData_v4", alice, many(64)));
    assert.strictEqual(codeOf("eth_signTypedData_v4", alice, many(65)), -32602);
  });

  it("has each field once: of two of one name, both are signed and one is seen", () => {
    const types = {
      A: [
        { name: "to", type: "B" },
        { name: "to", type: "C" },
      ],
      B: [{ name: "one", type: "string" }],
      C: [{ name: "two", type: "string" }],
    };
    const data = { types, primaryType: "A", domain: {}, message: { to: { one: "", two: "" } } };
    assert.strictEqual(codeOf("eth_signTypedData_v4", alice, data), -32602);
  });

  it("shows its fields in the order they are signed in", () => {
    const message = { path: [], value: "1", spender: bob };
    assert.deepStrictEqual(
      Object.keys(asked("eth_signTypedData_v4", alice, { ...permit, message }).data.message),
      ["spender", "value", "path"],
    );
  });

  it("is read in a time that goes with its length, whatever is in it", () => {
    const wide = Array.from({ length: 8_000 }, (_, place) => ({ name: `a${place}`, type: "B" }));
    const cases = [
      { ...permit, types: { A: [{ name: "a", type: `${"[]".repeat(150_000)}x` }] } },
      { ...permit, primaryType: `x${"[]".repeat(150_000)}` },
      // many values of a type of many fields: a hundred thousand times eight thousand
      {
        types: { A: [{ name: "a", type: "B[]" }], B: wide },
        primaryType: "A",
        domain: {},
        message: { a: Array.from({ length: 100_000 }, () => ({})) },
      },
    ];
    for (const data of cases) {
      const text = JSON.stringify(data);
      // the best of three: other tests run beside this one
      const times = [1, 2, 3].map(() => {
        const before = performance.now();
        read("eth_signTypedData_v4", alice, text);
        return performance.now() - before;
      });
      assert.isBelow(Math.min(...times), 500, text.slice(0, 80));
    }
  });

  it.effect("is signed as the same bytes with and without what was taken out", () =>
    Effect.gen(function* () {
      const key = Redacted.make(`0x${"11".repeat(32)}`);
      const account = "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a";
      const signer = SignOnly.privateKey(key);
      const own = { chainId: 1, accounts: [Address.makeUnsafe(account)] };
      const noisy = { ...permit, message: { ...permit.message, note: "x" } };
      const { data } = Result.getOrThrow(
        Asks.read("eth_signTypedData_v4", [account, JSON.stringify(noisy)], own),
      ) as Extract<ReturnType<typeof asked>, { _tag: "TypedData" }>;
      const [first, second] = yield* Effect.all([
        Signer.signTypedData(data),
        Signer.signTypedData(noisy),
      ]).pipe(Effect.provide(signer));
      assert.strictEqual(first, second);
    }),
  );

  it("keeps every digit of a long integer written as a number", () => {
    const text = JSON.stringify(permit).replace('"value":"5"', `"value":${2n ** 255n}`);
    assert.strictEqual(
      asked("eth_signTypedData_v4", alice, text).data.message.value,
      String(2n ** 255n),
    );
  });

  it("is refused for another chain than the one it is asked on", () => {
    const on = (chainId: unknown) => ({ ...permit, domain: { ...permit.domain, chainId } });
    for (const chainId of [1, "1", "0x1"]) {
      assert.isUndefined(codeOf("eth_signTypedData_v4", alice, on(chainId)));
    }
    for (const chainId of [10, "10", 0, "one", {}]) {
      assert.strictEqual(codeOf("eth_signTypedData_v4", alice, on(chainId)), -32602);
    }
    assert.strictEqual(codeOf("eth_signTypedData_v4", USDC, permit), 4100);
  });

  it("that is none is refused, whatever its names are", () => {
    for (const data of [
      undefined,
      "{",
      {},
      { ...permit, primaryType: "Mail" },
      { ...permit, primaryType: "constructor" },
      { ...permit, types: { ...permit.types, Permit: "address" } },
      { ...permit, types: { ...permit.types, Permit: [{ name: "spender" }] } },
    ]) {
      assert.strictEqual(codeOf("eth_signTypedData_v4", alice, data), -32602);
    }
    const strange = JSON.stringify({
      ...permit,
      types: { ...permit.types, Permit: [{ name: "__proto__", type: "Hop" }] },
      message: "MESSAGE",
    }).replace('"MESSAGE"', '{"__proto__":{"to":"0x00","note":"x"}}');
    const { message } = asked("eth_signTypedData_v4", alice, strange).data;
    assert.deepStrictEqual(Object.entries(message), [["__proto__", { to: "0x00" }]]);
    // a type that holds itself ends with the value
    const list = { ...permit, types: { Permit: [{ name: "next", type: "Permit" }] } };
    const { data } = asked("eth_signTypedData_v4", alice, {
      ...list,
      message: { next: { next: { note: 1 } } },
    });
    assert.deepStrictEqual(data.message, { next: { next: {} } });
  });
});

describe("a transaction", () => {
  it("is one call, and the fields the app set", () => {
    assert.deepStrictEqual(asked("eth_sendTransaction", { from: bob, to: USDC, value: "0x5" }), {
      _tag: "Transaction",
      from: bob,
      call: { to: USDC.toLowerCase(), data: "0x", value: 5n },
      fields: {},
      sends: true,
    });
    const set = {
      to: alice,
      input: "0xABcd",
      chainId: "0x1",
      gas: "0x5208",
      maxFeePerGas: 7,
      maxPriorityFeePerGas: "0x01",
      nonce: "0x0",
      type: "0x2",
      accessList: [{ address: USDC, storageKeys: [`0x${"00".repeat(32)}`] }],
    };
    const accessList = [{ address: USDC.toLowerCase(), storageKeys: [`0x${"00".repeat(32)}`] }];
    // sent by the wallet: the fee and the nonce are its own
    const sent = asked("eth_sendTransaction", { ...set, gasPrice: "much", nonce: "next" });
    assert.deepStrictEqual(sent.fields, { gas: 21_000n, accessList });
    const { call, fields, sends } = asked("eth_signTransaction", set);
    assert.deepStrictEqual(call, { to: alice, data: "0xabcd", value: 0n });
    assert.isFalse(sends);
    assert.deepStrictEqual(fields, {
      gas: 21_000n,
      maxFeePerGas: 7n,
      maxPriorityFeePerGas: 1n,
      nonce: 0,
      type: "eip1559",
      accessList,
    });
    // null is what some apps leave out
    const nothing = { to: alice, gas: null, nonce: null, type: null, data: null, value: null };
    assert.deepStrictEqual(asked("eth_sendTransaction", nothing).fields, {});
    assert.strictEqual(asked("eth_sendTransaction", { data: "0x6000" }).call.to, undefined);
    // the largest there is, and one with zeros before it
    const most = `0x00${"f".repeat(64)}`;
    const { value } = asked("eth_sendTransaction", { to: alice, value: most }).call;
    assert.strictEqual(value, 2n ** 256n - 1n);
  });

  it("that cannot be read, or not in one way, is refused", () => {
    const wrong = [
      {},
      { to: "0x12" },
      // one letter of the checksum
      { to: USDC.replace("A0b", "a0b") },
      { to: alice, data: "0x123" },
      { to: alice, data: "0x12", input: "0x13" },
      { to: alice, value: "5" },
      { to: alice, value: -5 },
      { to: alice, value: "0xzz" },
      { to: alice, value: `0x1${"0".repeat(64)}` },
      { to: alice, value: `0x${"f".repeat(300_000)}` },
      { to: alice, gas: "much" },
      { to: alice, accessList: [{ address: "0x" }] },
      { to: alice, chainId: "0xa" },
    ];
    for (const transaction of wrong) {
      assert.strictEqual(
        codeOf("eth_sendTransaction", transaction),
        -32602,
        JSON.stringify(transaction),
      );
    }
    assert.strictEqual(codeOf("eth_sendTransaction", { from: USDC, to: alice }), 4100);
    for (const wrong of [{ nonce: "0xffffffffffffffffff" }, { nonce: "1" }, { gasPrice: "5" }]) {
      assert.strictEqual(codeOf("eth_signTransaction", { to: alice, ...wrong }), -32602);
    }
  });

  it("with what this wallet would drop is refused", () => {
    for (const more of [
      { authorizationList: [] },
      { blobs: ["0x"] },
      { blobVersionedHashes: ["0x"] },
      { type: "0x4" },
      { type: "0x7e" },
      { type: "eip7702" },
    ]) {
      assert.strictEqual(codeOf("eth_sendTransaction", { to: alice, ...more }), 4200);
    }
  });
});

describe("several calls", () => {
  it("are read each as a transaction is", () => {
    const batch = {
      version: "2.0.0",
      id: "0x01",
      from: bob,
      chainId: "0x1",
      atomicRequired: false,
      calls: [
        { to: USDC, data: "0x12" },
        { to: alice, value: "0x1", capabilities: { a: { optional: true } } },
      ],
      capabilities: { paymasterService: { url: "https://example.com", optional: true } },
    };
    assert.deepStrictEqual(asked("wallet_sendCalls", batch), {
      _tag: "Calls",
      from: bob,
      calls: [
        { to: USDC.toLowerCase(), data: "0x12", value: 0n },
        { to: alice, data: "0x", value: 1n },
      ],
      atomicRequired: false,
      capabilities: { paymasterService: { url: "https://example.com", optional: true } },
      id: "0x01",
    });
    // said by nobody, all or nothing is what is safe
    assert.isTrue(asked("wallet_sendCalls", { calls: [{ to: alice }] }).atomicRequired);
  });

  it("that cannot be read, or done, are refused", () => {
    const calls = [{ to: alice }];
    const cases: ReadonlyArray<readonly [number, unknown]> = [
      [-32602, { calls: [] }],
      [-32602, {}],
      [-32602, { calls: [{ to: alice }, { to: "0x" }] }],
      [-32602, { calls, chainId: "0xa" }],
      [
        -32602,
        {
          calls: [
            { to: alice, chainId: "0x1" },
            { to: alice, chainId: "0xa" },
          ],
        },
      ],
      [-32602, { calls, id: 5 }],
      [-32602, { calls, id: `0x${"00".repeat(4097)}` }],
      [5700, { calls: [{ to: alice, capabilities: { gasLimitOverride: {} } }] }],
      [4100, { calls, from: USDC }],
    ];
    for (const [code, batch] of cases) assert.strictEqual(codeOf("wallet_sendCalls", batch), code);
  });
});

it("a question of the wallet is for nobody to answer, and an unknown method is not read", () => {
  assert.deepStrictEqual(asked("wallet_getCallsStatus", 5), { _tag: "Read" });
  assert.deepStrictEqual(asked("eth_accounts"), { _tag: "Read" });
  assert.deepStrictEqual(asked("wallet_watchAsset", {}), { _tag: "Other" });
});
