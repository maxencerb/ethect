import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { Address, type Hash, Tx } from "../../src/index.ts";

/** Alice in EIP-55, as it is written, and as the address she is in memory. */
const ALICE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const alice = Address.makeUnsafe(ALICE);
const hashOf = (byte: string) => `0x${byte.repeat(32)}` as Hash.Hash;

/** What a key gives for two calls: a hash each, and what each went out with. */
const ofAKey: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa"), hashOf("bb")],
  nonces: [7, 8],
  fields: [
    { nonce: 7, gas: 21_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 10n ** 9n },
    {
      nonce: 8,
      gas: 60_000n,
      gasPrice: 3n * 10n ** 9n,
      accessList: [{ address: alice, storageKeys: [hashOf("01")] }],
      type: "eip2930",
    },
  ],
  from: alice,
  chainId: 1,
};

/** What a signer that signs in the program gives: what each transaction does, as one hash. */
const withContents: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa"), hashOf("bb")],
  nonces: [7, 8],
  contents: [hashOf("dd"), hashOf("ee")],
  from: alice,
  chainId: 1,
};

/** After a speed-up of the first one. The second one deploys: it has no target. */
const replaced: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa"), hashOf("bb")],
  others: [[hashOf("cc")], []],
  nonces: [7, 8],
  calls: [
    { to: alice, data: "0x01", value: 10n ** 18n },
    { to: undefined, data: "0x6001", value: 0n },
  ],
  from: alice,
  chainId: 1,
};

/** What a wallet gives for one call: the hash, and nothing it does not know. */
const ofAWallet: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("cc")],
  from: alice,
  chainId: 8453,
};

const handle: Tx.Handle = {
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  from: alice,
  chainId: 10,
};

/** The same, of a wallet that said which transactions the batch went out in. */
const named: Tx.Handle = {
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  hashes: [hashOf("bb"), hashOf("aa")],
  from: alice,
  chainId: 10,
};

/** What a key gives for one call, with no access list. */
const ofAKeyOnce: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa")],
  nonces: [7],
  fields: [
    { nonce: 7, gas: 21_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 10n ** 9n },
  ],
  from: alice,
  chainId: 1,
};

/** What was stored before a pending held its fees: the nonces, and no fields. */
const withNonces: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa")],
  nonces: [7],
  from: alice,
  chainId: 1,
};

/** What a key gives for calls its account runs as one, and delegates for (EIP-7702). */
const ofABatch: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa")],
  nonces: [7],
  fields: [
    {
      nonce: 7,
      gas: 21_000n,
      maxFeePerGas: 20_000_000_000n,
      maxPriorityFeePerGas: 10n ** 9n,
      authorizationList: [
        { chainId: 1n, address: alice, nonce: 8n, yParity: 1, r: hashOf("a1"), s: "0x2c" },
      ],
    },
  ],
  from: alice,
  chainId: 1,
  atomic: true,
};

const AA = hashOf("aa");
const BB = hashOf("bb");
const CC = hashOf("cc");
const SLOT = hashOf("01");
const FEES = '"gas":"0x5208","maxFeePerGas":"0x4a817c800","maxPriorityFeePerGas":"0x3b9aca00"';

/** What `Tx.toJson` wrote of each before it went through `Tx.Pending`. */
const written: ReadonlyArray<readonly [string, Tx.Pending, string]> = [
  [
    "of a key, with an access list",
    ofAKey,
    `{"_tag":"Transactions","hashes":["${AA}","${BB}"],"nonces":[7,8],"fields":[{"nonce":7,${FEES}},{"nonce":8,"gas":"0xea60","gasPrice":"0xb2d05e00","accessList":[{"address":"${ALICE}","storageKeys":["${SLOT}"]}],"type":"eip2930"}],"from":"${ALICE}","chainId":1}`,
  ],
  [
    "of a key, without an access list",
    ofAKeyOnce,
    `{"_tag":"Transactions","hashes":["${AA}"],"nonces":[7],"fields":[{"nonce":7,${FEES}}],"from":"${ALICE}","chainId":1}`,
  ],
  [
    "with nonces and no fields",
    withNonces,
    `{"_tag":"Transactions","hashes":["${AA}"],"nonces":[7],"from":"${ALICE}","chainId":1}`,
  ],
  [
    "with what each transaction does",
    withContents,
    `{"_tag":"Transactions","hashes":["${AA}","${BB}"],"nonces":[7,8],"contents":["${hashOf("dd")}","${hashOf("ee")}"],"from":"${ALICE}","chainId":1}`,
  ],
  [
    "with what was sent last, and what it replaced",
    replaced,
    `{"_tag":"Transactions","hashes":["${AA}","${BB}"],"others":[["${CC}"],[]],"nonces":[7,8],"calls":[{"to":"${ALICE}","data":"0x01","value":"0xde0b6b3a7640000"},{"to":null,"data":"0x6001","value":"0x0"}],"from":"${ALICE}","chainId":1}`,
  ],
  [
    "of a wallet, with neither",
    ofAWallet,
    `{"_tag":"Transactions","hashes":["${CC}"],"from":"${ALICE}","chainId":8453}`,
  ],
  [
    "that is a handle",
    handle,
    `{"_tag":"Handle","kind":"eip5792","id":"0xb47c","from":"${ALICE}","chainId":10}`,
  ],
];

/** What a text holds: a pending, or none. */
const read = (text: string | null | undefined) => Effect.runSync(Tx.fromJson(text));
/** The failure of a text that holds something else. */
const refused = (text: string) => Effect.runSync(Effect.flip(Tx.fromJson(text)));

describe("Tx.toJson and Tx.fromJson", () => {
  for (const [name, pending] of [
    ["of a key, with what each transaction went out with", ofAKey],
    ["of a wallet, which says the hash alone", ofAWallet],
    ["of a batch, with what its account authorized", ofABatch],
    ["with what each transaction does", withContents],
    ["with what was sent last, and what it replaced", replaced],
    ["that is a handle", handle],
    ["that is a handle with its transactions", named],
  ] as const) {
    it(`a pending ${name} is read back as it was written`, () => {
      assert.deepStrictEqual(read(Tx.toJson(pending)), Option.some(pending));
    });
  }

  for (const [name, pending, text] of written) {
    it(`a pending ${name} is written as it was before the schema`, () => {
      assert.strictEqual(Tx.toJson(pending), text);
    });
  }

  it("the transactions of a handle are beside its id", () => {
    assert.strictEqual(
      Tx.toJson(named),
      `{"_tag":"Handle","kind":"eip5792","id":"0xb47c","hashes":["${BB}","${AA}"],"from":"${ALICE}","chainId":10}`,
    );
  });

  it("the fees are written as the hex quantities a node writes", () => {
    const { fields } = JSON.parse(Tx.toJson(ofAKey));
    assert.deepStrictEqual(fields[0], {
      nonce: 7,
      gas: "0x5208",
      maxFeePerGas: "0x4a817c800",
      maxPriorityFeePerGas: "0x3b9aca00",
    });
  });

  it("an authorization is written as a node takes it, and a batch says it is one", () => {
    const { fields, atomic } = JSON.parse(Tx.toJson(ofABatch));
    assert.isTrue(atomic);
    assert.deepStrictEqual(fields[0].authorizationList, [
      { chainId: "0x1", nonce: "0x8", address: ALICE, yParity: "0x1", r: hashOf("a1"), s: "0x2c" },
    ]);
    // what is not one does not say it
    assert.notInclude(Tx.toJson(ofAKey), "atomic");
    assert.deepStrictEqual(
      refused(Tx.toJson(ofABatch).replace('"atomic":true', '"atomic":false')).reason._tag,
      "Unreadable",
    );
  });

  it("a transaction that carried blobs is stored with their names, and not with the blobs", () => {
    const [sent] = ofAKeyOnce.fields!;
    const blobs = { blobVersionedHashes: [hashOf("01")], maxFeePerBlobGas: 2n };
    const pending: Tx.Transactions = { ...ofAKeyOnce, fields: [{ ...sent, ...blobs }] };
    const written = JSON.parse(Tx.toJson(pending));
    assert.deepInclude(written.fields[0], { ...blobs, maxFeePerBlobGas: "0x2" });
    assert.deepStrictEqual(read(Tx.toJson(pending)), Option.some(pending));
  });

  it("the addresses are written in EIP-55: the sender, and those of an access list", () => {
    const checksummed = Address.checksum(alice);
    const { from, fields } = JSON.parse(Tx.toJson(ofAKey));
    assert.strictEqual(from, checksummed);
    assert.deepStrictEqual(fields[1].accessList, [
      { address: checksummed, storageKeys: [hashOf("01")] },
    ]);
    for (const pending of [ofAKey, ofAWallet, handle]) {
      assert.notInclude(Tx.toJson(pending), alice);
    }
  });

  it("JSON.stringify alone throws on a pending of a key: its fees are bigints", () => {
    assert.throws(() => JSON.stringify(ofAKey), TypeError);
    // one that holds none is the same text, but for its address, which is in EIP-55
    const from = Address.checksum(alice);
    assert.strictEqual(Tx.toJson(ofAWallet), JSON.stringify({ ...ofAWallet, from }));
    assert.strictEqual(Tx.toJson(handle), JSON.stringify({ ...handle, from }));
  });

  it("reads what was stored before a pending held its fees", () => {
    // written with `JSON.stringify(pending)`, as the pages said until now
    const transactions = `{"_tag":"Transactions","hashes":["${hashOf("aa")}"],"nonces":[7],"from":"${alice}","chainId":1}`;
    assert.deepStrictEqual(
      read(transactions),
      Option.some({
        _tag: "Transactions" as const,
        hashes: [hashOf("aa")],
        nonces: [7],
        from: alice,
        chainId: 1,
      }),
    );
    const stored = `{"_tag":"Handle","kind":"eip5792","id":"0xb47c","from":"${alice}","chainId":10}`;
    assert.deepStrictEqual(read(stored), Option.some(handle));
  });

  it("an address in lower case, as it was stored before, is read as the address it is", () => {
    const checksummed = Address.checksum(alice);
    for (const pending of [ofAKey, ofAWallet, handle]) {
      const stored = Tx.toJson(pending).replaceAll(checksummed, alice);
      assert.include(stored, alice);
      assert.deepStrictEqual(read(stored), Option.some(pending));
    }
    // and in upper case, which no one wrote: the case is not read as a checksum
    const upper = `0x${alice.slice(2).toUpperCase()}`;
    const shouted = Tx.toJson(ofAWallet).replace(checksummed, upper);
    assert.deepStrictEqual(read(shouted), Option.some(ofAWallet));
  });

  it("null, nothing in the local storage, is none", () => {
    assert.deepStrictEqual(read(null), Option.none());
  });

  it("undefined, no such cookie, is none", () => {
    assert.deepStrictEqual(read(undefined), Option.none());
  });

  it("an empty text was cut, and is lost: it is not nothing", () => {
    const lost = refused("");
    assert.deepStrictEqual(lost.reason, { _tag: "Unreadable", begins: "" });
    assert.include(lost.message, "is no pending that can be read here. It is empty.");
  });

  it("what is stored and is no pending is lost, and never none: it may have been sent", () => {
    const not = [
      "not json",
      // a hash alone, a text that was cut, and one that lost its first characters
      hashOf("cc"),
      Tx.toJson(ofAKey).slice(0, 200),
      Tx.toJson(ofAKey).slice(1),
      "null",
      "[]",
      "{}",
      '{"_tag":"Transactions"}',
      '{"_tag":"Elsewhere","hashes":[],"from":"0x00","chainId":1}',
      // a hash that is not one, a chain id that is no count, a fee that is no quantity
      Tx.toJson(ofAWallet).replace(hashOf("cc"), "0xcc"),
      Tx.toJson(ofAWallet).replace("8453", "-1"),
      Tx.toJson(ofAWallet).replace("8453", "1.5"),
      Tx.toJson(ofAKey).replace('"0x5208"', '"a lot"'),
      Tx.toJson(ofAKey).replace('"0x5208"', "21000.5"),
      Tx.toJson(handle).replace('"0xb47c"', "7"),
    ];
    for (const text of not) {
      const lost = refused(text);
      assert.instanceOf(lost, Tx.Lost, text);
      assert.deepStrictEqual(lost.reason._tag, "Unreadable", text);
      assert.isUndefined(lost.pending);
      assert.isEmpty(lost.receipts);
      // so nothing is signed again, and nothing is said to be over
      assert.isFalse(Tx.isUnsent(lost));
      assert.isFalse(Tx.isOutcome(lost));
    }
  });

  it("says how the text begins, and never all of it", () => {
    assert.strictEqual(
      refused(hashOf("cc")).message,
      `What was stored is no pending that can be read here. It begins with "0x${"cc".repeat(11)}…". What it was stored for may have been sent: look for it before you send again. A newer version of ethect may have written it, or it was cut, or it is a hash alone, which \`Tx.wait\` takes`,
    );
    const signed = `0x${"5e".repeat(65)}`;
    const cut = Tx.toJson({ ...handle, kind: "erc4337", signed } as Tx.Handle).slice(0, -1);
    const lost = refused(cut);
    assert.deepStrictEqual(lost.reason, {
      _tag: "Unreadable",
      begins: `${cut.slice(0, 24)}…`,
    });
    for (const text of [lost.message, JSON.stringify(lost), String(lost)]) {
      assert.notInclude(text, "5e5e");
    }
    // what would turn a line of a log around
    const turned = refused(`${String.fromCharCode(0x202e)}abc`);
    assert.deepStrictEqual(turned.reason, { _tag: "Unreadable", begins: "<U+202E>abc" });
  });

  it("what it does not know of is left out, and the rest is read", () => {
    const stored = JSON.stringify({ ...ofAWallet, later: "a field of a later version" });
    assert.deepStrictEqual(read(stored), Option.some(ofAWallet));
  });

  it("a key set to undefined is written as an absent key, as JSON.stringify leaves it out", () => {
    // what a program without `exactOptionalPropertyTypes` may write
    const loose = { ...ofAWallet, nonces: undefined, fields: undefined } as unknown as Tx.Pending;
    assert.strictEqual(Tx.toJson(loose), Tx.toJson(ofAWallet));
    const unset: Tx.Transactions = {
      ...ofAKeyOnce,
      fields: [{ ...ofAKeyOnce.fields![0], gasPrice: undefined, type: undefined }],
    };
    assert.strictEqual(Tx.toJson(unset), Tx.toJson(ofAKeyOnce));
  });

  it("what no signer gives is written all the same, and read as no pending: it never throws", () => {
    const odd: ReadonlyArray<Tx.Pending> = [
      { ...ofAWallet, chainId: 1.5 },
      { ...ofAWallet, chainId: -1 },
      { ...ofAWallet, chainId: Number.NaN },
      { ...ofAKeyOnce, nonces: [Number.MAX_SAFE_INTEGER + 2] },
      { ...ofAKeyOnce, fields: [{ gas: -1n }] },
    ];
    for (const pending of odd) {
      const text = Tx.toJson(pending);
      assert.isString(text);
      assert.strictEqual(refused(text).reason._tag, "Unreadable", text);
    }
  });
});

describe("Tx.id", () => {
  it("is the hash of a transaction, the last of several, and the id of a handle", () => {
    assert.strictEqual(Tx.id(ofAWallet), hashOf("cc"));
    assert.strictEqual(Tx.id(replaced), hashOf("bb"));
    assert.strictEqual(Tx.id(named), "0xb47c");
  });
});

describe("Tx.Pending", () => {
  /** The arguments of a command of one's own, kept as data. */
  const Deposit = Schema.Struct({ amount: Schema.BigIntFromString, pending: Tx.Pending });

  for (const [name, pending] of [
    ["of a key", ofAKey],
    ["of a wallet", ofAWallet],
    ["that is a handle", handle],
  ] as const) {
    it.effect(`a field holding a pending ${name} encodes to JSON data and decodes back`, () =>
      Effect.gen(function* () {
        const encoded = yield* Schema.encodeEffect(Deposit)({ amount: 5n, pending });
        // the data `Tx.toJson` writes as text
        assert.deepStrictEqual(encoded, { amount: "5", pending: JSON.parse(Tx.toJson(pending)) });
        // plain data: JSON holds it as it is
        assert.deepStrictEqual(JSON.parse(JSON.stringify(encoded)), encoded);
        assert.deepStrictEqual(yield* Schema.decodeUnknownEffect(Deposit)(encoded), {
          amount: 5n,
          pending,
        });
      }),
    );
  }

  it.effect("the data of a pending decodes from what was stored, in any case", () =>
    Effect.gen(function* () {
      const decode = Schema.decodeUnknownEffect(Deposit);
      // lowercase, as `Tx.toJson` wrote before addresses were checksummed
      const lowercase = JSON.parse(Tx.toJson(ofAKey).replaceAll(ALICE, alice));
      assert.deepStrictEqual(yield* decode({ amount: "5", pending: lowercase }), {
        amount: 5n,
        pending: ofAKey,
      });
      // what `JSON.stringify` wrote before a pending held its fees
      const before = { _tag: "Transactions", hashes: [AA], nonces: [7], from: alice, chainId: 1 };
      assert.deepStrictEqual(yield* decode({ amount: "5", pending: before }), {
        amount: 5n,
        pending: withNonces,
      });
    }),
  );

  it.effect(
    "data that is no pending fails to decode, and a pending that is no valid one to encode",
    () =>
      Effect.gen(function* () {
        const data = JSON.parse(Tx.toJson(ofAWallet));
        for (const pending of [
          { ...data, chainId: "8453" },
          { ...data, hashes: ["0xcc"] },
          { ...data, from: "0x00" },
          { ...data, _tag: "Elsewhere" },
        ]) {
          yield* Effect.flip(Schema.decodeUnknownEffect(Tx.Pending)(pending));
        }
        yield* Effect.flip(Schema.encodeEffect(Tx.Pending)({ ...ofAWallet, chainId: 1.5 }));
      }),
  );
});
