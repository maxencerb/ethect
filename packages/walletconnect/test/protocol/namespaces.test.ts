import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import * as Address from "@ethect/core/Address";
import * as Namespaces from "../../src/protocol/namespaces.ts";

const alice = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const bob = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const lower = alice.toLowerCase();

const accounts = (namespaces: unknown) =>
  Namespaces.accountsOf(Namespaces.read(namespaces)).map(
    ({ address, chainId }) => `${chainId} ${address}`,
  );

describe("namespaces", () => {
  it("has the chains of its accounts, and not those of `chains`", () => {
    const grants = Namespaces.read({
      eip155: {
        chains: ["eip155:1", "eip155:137"],
        accounts: [`eip155:1:${alice}`, `eip155:10:${alice}`],
        methods: ["personal_sign"],
        events: [],
      },
    });
    assert.deepStrictEqual(Namespaces.chainsOf(grants), [1, 10]);
    assert.isTrue(Namespaces.allows(grants, 10, "personal_sign"));
    assert.isFalse(Namespaces.allows(grants, 137, "personal_sign"));
    assert.isFalse(Namespaces.allows(grants, 1, "eth_sign"));
  });

  it("reads a namespace that is one chain, and keeps its methods to it", () => {
    const grants = Namespaces.read({
      "eip155:1": { accounts: [`eip155:1:${alice}`], methods: ["personal_sign"], events: [] },
      "eip155:8453": {
        accounts: [`eip155:8453:${bob}`],
        methods: ["wallet_sendCalls"],
        events: [],
      },
    });
    assert.deepStrictEqual(Namespaces.chainsOf(grants), [1, 8453]);
    assert.isTrue(Namespaces.allows(grants, 8453, "wallet_sendCalls"));
    assert.isFalse(Namespaces.allows(grants, 1, "wallet_sendCalls"));
  });

  it("leaves out what it cannot use, and keeps the rest", () => {
    assert.deepStrictEqual(
      accounts({
        solana: {
          accounts: [
            "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7S3P4HxJpyyigGzodYwHtCxZyUQe9JiBMHyRWXArAaKv",
          ],
        },
        eip155x: { accounts: [`eip155x:1:${alice}`] },
        eip155: {
          accounts: [
            `eip155:1:${alice}`,
            `eip155:1:${lower}`,
            `eip155:${alice}`,
            alice,
            "eip155:1:0x1234",
            7,
            null,
          ],
          methods: "personal_sign",
        },
      }),
      [`1 ${lower}`],
    );
    for (const nothing of [undefined, null, [], "eip155", {}, { eip155: null }, { eip155: {} }]) {
      assert.deepStrictEqual(Namespaces.read(nothing), []);
    }
  });

  it("reads a chain and an address in every way a wallet writes them", () => {
    for (const written of [10, "10", "0xa", "0xA", "eip155:10"]) {
      assert.strictEqual(Namespaces.chainOf(written), 10, String(written));
    }
    for (const written of [0, -1, 1.5, "", "ten", "eip155:", null, {}, "0x"]) {
      assert.isUndefined(Namespaces.chainOf(written), JSON.stringify(written));
    }
    // a checksum that is wrong is still that address
    for (const written of [alice, lower, `eip155:10:${alice}`, alice.replace("d8dA", "D8da")]) {
      assert.strictEqual(Namespaces.addressOf(written), lower);
    }
  });

  it("asks for everything as optional, once", () => {
    assert.deepStrictEqual(Namespaces.proposed([1, 10, 1], ["a", "a"], ["b"]), {
      eip155: { chains: ["eip155:1", "eip155:10"], methods: ["a"], events: ["b"] },
    });
  });
});

/** What an app asks for in a namespace of the specification. */
const namespace = (more: object = {}) => ({ methods: ["personal_sign"], events: [], ...more });
const why = <A>(result: Result.Result<A, Namespaces.Problem>) =>
  Result.isFailure(result) ? [result.failure.code, result.failure.message] : undefined;

describe("what an app asks", () => {
  // the cases of the specification, by their numbers there
  const cases: ReadonlyArray<readonly [string, object, number | undefined, string?]> = [
    ["1.1 no optional one", { "eip155:10": namespace() }, undefined],
    ["1.2 no chain", { eip155: namespace({ chains: [] }) }, 5100, "Chains must not be empty"],
    [
      "1.3 the chain in the name",
      { eip155: namespace({ chains: ["eip155:1"] }), "eip155:10": namespace() },
      undefined,
    ],
    [
      "1.4 no CAIP-2",
      { eip155: namespace({ chains: ["42"] }) },
      5100,
      'Chains must be CAIP-2 compliant: "42"',
    ],
    ["1.5 no method", { eip155: { chains: ["eip155:1"], methods: [], events: [] } }, undefined],
    [
      "1.6 a chain of another namespace",
      { eip155: namespace({ chains: ["eip155:1", "cosmos:cosmoshub-4"] }) },
      5100,
      "Chains must be defined in matching namespace",
    ],
    [
      "1.7 a name that is none",
      { "**": namespace({ chains: ["**:1"] }) },
      5104,
      'Namespace formatting must match CAIP-2: "**"',
    ],
    [
      "1.8 one of two",
      { eip155: namespace({ chains: ["eip155:1"] }), "": namespace({ chains: [":1"] }) },
      5104,
      'Namespace formatting must match CAIP-2: ""',
    ],
    ["1.9 nothing", {}, undefined],
    [
      "of another family of chains",
      { solana: namespace({ chains: ["solana:mainnet"] }) },
      5104,
      "The app needs an account of solana, and this wallet has Ethereum's alone",
    ],
  ];
  for (const [name, required, code, message] of cases) {
    it(`${name}: ${code ?? "valid"}`, () => {
      assert.deepStrictEqual(
        why(Namespaces.asked(required, {})),
        code === undefined ? undefined : [code, message],
      );
      // what is optional and cannot be read is left out
      assert.isUndefined(why(Namespaces.asked({}, required)));
    });
  }

  it("is all of it, what it requires first", () => {
    const asked = Result.getOrThrow(
      Namespaces.asked(
        { "eip155:10": namespace() },
        {
          eip155: { chains: ["eip155:1", "eip155:10"], methods: ["a"], events: ["b"] },
          solana: namespace({ chains: ["solana:mainnet"], methods: ["c"] }),
        },
      ),
    );
    assert.deepStrictEqual(asked, {
      required: { chains: [10], methods: ["personal_sign"], events: [] },
      chains: [10, 1],
      methods: ["personal_sign", "a"],
      events: ["b"],
      anything: false,
    });
  });
});

describe("what a wallet approves", () => {
  const has = {
    chains: [1, 8453],
    accounts: [Address.makeUnsafe(alice), Address.makeUnsafe(bob)],
    methods: ["personal_sign", "eth_sendTransaction"],
  };
  const agreed = (required: object, optional: object, offer: Partial<typeof has> = {}) =>
    Namespaces.agreed(Result.getOrThrow(Namespaces.asked(required, optional)), {
      ...has,
      ...offer,
    });

  it("is what it has, for an app that names nothing", () => {
    const twice = {
      accounts: [Address.makeUnsafe(bob)],
      methods: [...has.methods, ...has.methods],
    };
    const grant = Result.getOrThrow(agreed({}, {}, twice));
    assert.deepStrictEqual(grant, {
      accounts: [
        { address: Address.makeUnsafe(bob), chainId: 1 },
        { address: Address.makeUnsafe(bob), chainId: 8453 },
      ],
      methods: has.methods,
      events: ["chainChanged", "accountsChanged"],
    });
    assert.deepStrictEqual(Namespaces.written(grant).eip155!.accounts, [
      `eip155:1:${bob}`,
      `eip155:8453:${bob}`,
    ]);
  });

  it("is nothing with no account, or with no chain in common", () => {
    const wish = { "eip155:10": namespace() };
    assert.deepStrictEqual(why(agreed({}, {}, { accounts: [] })), [
      5103,
      "The wallet offers no account",
    ]);
    assert.strictEqual(why(agreed({}, wish))?.[0], 5100);
    assert.strictEqual(why(agreed(wish, {}))?.[0], 5100);
    assert.strictEqual(why(agreed({ "eip155:1": namespace({ methods: ["x"] }) }, {}))?.[0], 5101);
  });
});
