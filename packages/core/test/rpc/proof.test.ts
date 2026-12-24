import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit, Schema, Tracer } from "effect";
import { readFileSync } from "node:fs";
import { Address, CodecError, type Hash, Hex, Transport } from "../../src/index.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { keccak256 } from "../../src/primitives/Hash.ts";
import { type Block, Eth, Proof } from "../../src/rpc.ts";
import { listOf, nested } from "../harness/nested.ts";
import { type Account, pathOf, state, storage, trie, wordOf } from "../harness/trie.ts";

/** Numbers that look random and are the same at each run. */
const draw = (name: string, index: number): bigint =>
  BigInt(keccak256(new TextEncoder().encode(`${name} ${index}`)));
const addressOf = (index: number) =>
  Address.makeUnsafe(`0x${wordOf(draw("address", index)).slice(26)}`);

/** Slots whose paths share eight digits: a small value is then a node inside of another one. */
const CLOSE = [40_364n, 105_566n, 50_541n, 125_299n, 15_205n, 173_781n, 114_992n, 177_240n];
const NO_CODE = keccak256(new Uint8Array());

const accounts = new Map(
  Array.from({ length: 300 }, (_, index): [Address.Address, Account] => {
    const size = [0, 1, 2, 40, 0, 3][index % 6]!;
    const slots = new Map<bigint, bigint>(
      Array.from({ length: size }, (_, slot) => [
        slot % 2 === 0 ? BigInt(slot) : draw(`slot ${index}`, slot),
        slot % 3 === 0 ? BigInt(slot + 1) : draw(`value ${index}`, slot),
      ]),
    );
    // but for one of the eight, which is absent beside its neighbour
    if (index === 3) for (const slot of CLOSE.slice(1)) slots.set(slot, 1n + (slot % 9n));
    const codeHash = size === 0 ? NO_CODE : keccak256(Uint8Array.of(index));
    return [
      addressOf(index),
      { nonce: index % 5, balance: draw("balance", index) >> BigInt(index), codeHash, slots },
    ];
  }),
);
const { root, getProof } = state(accounts);

/** The proof of each account with the slots it holds, one it does not, and of accounts there are not. */
const proofs = Array.from({ length: 400 }, (_, index) => {
  const address = addressOf(index);
  const held = accounts.get(address)?.slots ?? new Map<bigint, bigint>();
  const extra = index === 3 ? [CLOSE[0]!] : [];
  return getProof(address, [...held.keys(), ...extra, draw("no slot", index)]);
});

const outcome = (proof: Proof.Proof, stateRoot: Hash.Hash = root) =>
  Effect.runSyncExit(Proof.verify(proof, stateRoot));
const refusal = (proof: Proof.Proof, stateRoot?: Hash.Hash): Proof.Invalid => {
  const exit = outcome(proof, stateRoot);
  assert(Exit.isFailure(exit), "the proof was taken");
  const failure = Cause.squash(exit.cause);
  assert.instanceOf(failure, Proof.Invalid);
  return failure as Proof.Invalid;
};

/** Another digit in the place of one. */
const flipped = <H extends Hex.Hex>(hex: H, at: number): H => {
  const digit = (Number.parseInt(hex[at]!, 16) ^ 1).toString(16);
  return `${hex.slice(0, at)}${digit}${hex.slice(at + 1)}` as H;
};

/** Each way to break the nodes of a proof: one gone, one twice, one changed, one of another proof. */
const broken = (nodes: ReadonlyArray<Hex.Hex>, stranger: Hex.Hex) => [
  ...nodes.flatMap((node, index) => [
    nodes.toSpliced(index, 1),
    nodes.toSpliced(index, 0, node),
    nodes.with(index, stranger),
    nodes.with(index, node.slice(0, -1) as Hex.Hex),
    nodes.with(index, `${node}00`),
    nodes.with(index, `${node}0`),
    ...[2, 3, node.length >> 1, node.length - 1].map((at) => nodes.with(index, flipped(node, at))),
  ]),
  [...nodes, stranger],
  [stranger, ...nodes],
];

describe("Proof.verify", () => {
  it("gives back the proof of every account and slot, there or not", () => {
    for (const proof of proofs) assert.deepStrictEqual(outcome(proof), Exit.succeed(proof));
    // some of their slots are nodes inside of others: they are proved by fewer entries
    const { storageProof } = proofs[3]!;
    const close = storageProof.filter(({ key }) => CLOSE.includes(BigInt(key)));
    assert.strictEqual(close.length, 8);
    const [absent, neighbour] = [close.find(({ value }) => value === 0n)!, close[0]!];
    assert.strictEqual(absent.key, wordOf(CLOSE[0]!));
    assert.isTrue(neighbour.value > 0n);
  });

  it("refuses a proof with any of its nodes broken", () => {
    let count = 0;
    const stranger = storage(new Map([[5n, 5n]])).prove(pathOf(wordOf(5n)))[0]!;
    for (const proof of [...proofs.slice(0, 12), ...proofs.slice(300, 304)]) {
      for (const accountProof of broken(proof.accountProof, stranger)) {
        const { part, key } = refusal({ ...proof, accountProof });
        assert.deepStrictEqual([part, key], ["account", undefined]);
        count++;
      }
      for (const slot of proof.storageProof) {
        for (const nodes of broken(slot.proof, stranger)) {
          const storageProof = [{ ...slot, proof: nodes }];
          const { part, key } = refusal({ ...proof, storageProof });
          assert.deepStrictEqual([part, key], ["storage", slot.key]);
          count++;
        }
      }
    }
    assert.isAbove(count, 3_000);
  });

  it("checks every slot, and names the one that does not hold", () => {
    const proof = getProof(addressOf(3), [0n, 2n, 4n]);
    const slots = proof.storageProof;
    assert.isTrue(slots.every(({ value, proof }) => value > 0n && proof.length > 0));
    for (const [index, slot] of slots.entries()) {
      for (const lie of [{ value: slot.value + 1n }, { proof: slot.proof.slice(0, -1) }]) {
        const storageProof = slots.with(index, { ...slot, ...lie });
        const { part, key } = refusal({ ...proof, storageProof });
        assert.deepStrictEqual([part, key], ["storage", slot.key]);
      }
    }
  });

  it("refuses an address or a slot that is no hex, or of another size", () => {
    const proof = proofs[1]!;
    const { address } = proof;
    for (const other of [
      `${address}0`,
      `${address}00`,
      address.slice(0, -1),
      `${address.slice(0, -1)}g`,
    ]) {
      const failure = refusal({ ...proof, address: other as Address.Address });
      assert.strictEqual(failure.part, "account");
      assert.include(failure.message, "an address is 20 bytes of hex");
    }
    const [slot] = proof.storageProof;
    assert.strictEqual(slot!.key, wordOf(0n));
    for (const other of [`${wordOf(0n).slice(0, -1)}g`, "0xzz", "0x-0", "0", ""]) {
      const failure = refusal({ ...proof, storageProof: [{ ...slot!, key: other as Hex.Hex }] });
      assert.deepStrictEqual([failure.part, failure.key], ["storage", other]);
      assert.include(failure.message, "at most 32 bytes of hex");
    }
  });

  it("refuses each field that is not what the leaf holds", () => {
    for (const proof of proofs) {
      const lies: ReadonlyArray<readonly [string, bigint | number | string]> = [
        ["balance", proof.balance + 1n],
        ["nonce", proof.nonce + 1],
        ["codeHash", flipped(proof.codeHash!, 40)],
        ["storageHash", flipped(proof.storageHash, 40)],
        ...(proof.balance > 0n ? [["balance", 0n] as const] : []),
      ];
      for (const [field, lie] of lies) {
        const failure = refusal({ ...proof, [field]: lie });
        assert.strictEqual(failure.part, "account");
        assert.include(failure.message, `the node wrote the ${field} ${lie}, and`);
      }
      for (const slot of proof.storageProof) {
        for (const value of [slot.value + 1n, ...(slot.value > 0n ? [0n] : [])]) {
          const storageProof = [{ ...slot, value }];
          const failure = refusal({ ...proof, storageProof });
          assert.deepStrictEqual([failure.part, failure.key], ["storage", slot.key]);
          assert.include(failure.message, `wrote the value ${value}, and it gives ${slot.value}`);
        }
      }
    }
  });

  it("never proves something false, with the nodes of one account or slot under the name of another", () => {
    let refused = 0;
    for (const [index, proof] of proofs.entries()) {
      const other = proofs[(index + 1) % proofs.length]!;
      const swapped = { ...proof, address: other.address };
      // the same nodes may prove that both are absent, and nothing else
      if (Exit.isSuccess(outcome(swapped))) assert.isFalse(accounts.has(other.address));
      else refused++;
      const slots = accounts.get(proof.address)?.slots;
      for (const [at, slot] of proof.storageProof.entries()) {
        const { key } = proof.storageProof[(at + 1) % proof.storageProof.length]!;
        const storageProof = [{ ...slot, key }];
        if (Exit.isSuccess(outcome({ ...proof, storageProof }))) {
          assert.strictEqual(slot.value, slots?.get(BigInt(key)) ?? 0n);
        } else refused++;
      }
    }
    assert.isAbove(refused, 1000);
  });

  it("follows the storage from the root the account proof gives, not from the one that is written", () => {
    const proof = proofs[1]!;
    const forged = storage(new Map([[0n, 1_000_000n]]));
    const storageProof = [
      { key: wordOf(0n), value: 1_000_000n, proof: forged.prove(pathOf(wordOf(0n))) },
    ];
    assert.strictEqual(
      refusal({ ...proof, storageHash: forged.root, storageProof }).part,
      "account",
    );
    assert.strictEqual(refusal({ ...proof, storageProof }).part, "storage");
  });

  it("refuses a zero with no proof", () => {
    const proof = proofs[1]!;
    const bare = [{ key: wordOf(99n), value: 0n, proof: [] }];
    assert.include(refusal({ ...proof, storageProof: bare }).message, "it stops before its end");
    const gone = { ...proofs[300]!, accountProof: [] };
    assert.include(refusal(gone).message, "it stops before its end");
  });

  it("takes both ways to write that an account is absent, and a slot written short", () => {
    const absent = proofs[300]!;
    assert.strictEqual(absent.balance, 0n);
    const hashes = { codeHash: NO_CODE, storageHash: storage(new Map()).root };
    assert.isTrue(Exit.isSuccess(outcome({ ...absent, ...hashes })));
    const upper = `0x${NO_CODE.slice(2).toUpperCase()}` as Hash.Hash;
    assert.isTrue(Exit.isSuccess(outcome({ ...absent, codeHash: upper })));
    const { codeHash: _, ...scroll } = proofs[1]!;
    assert.isTrue(Exit.isSuccess(outcome(scroll)));
    const [slot] = proofs[1]!.storageProof;
    const short = (key: Hex.Hex) => ({ ...proofs[1]!, storageProof: [{ ...slot!, key }] });
    assert.strictEqual(slot!.key, wordOf(0n));
    for (const key of ["0x", "0x0", "0x00"] as const) {
      assert.isTrue(Exit.isSuccess(outcome(short(key))));
    }
    assert.include(refusal(short(`0x${"0".repeat(65)}`)).message, "at most 32 bytes");
    // zeros are for an account that is absent only
    assert.strictEqual(refusal({ ...proofs[0]!, storageHash: wordOf(0n) }).part, "account");
    assert.strictEqual(refusal({ ...proofs[0]!, codeHash: wordOf(0n) }).part, "account");
  });

  it("says what to do, and quotes no more than the start of what it was given", () => {
    const proof = proofs[1]!;
    const elsewhere = refusal(proof, wordOf(5n) as Hash.Hash);
    assert.strictEqual(
      elsewhere.message,
      `The proof of the account ${proof.address} does not hold: it does not start at the root ${wordOf(5n)}. Ask for the proof at the block that has this state root, and check that this is a \`stateRoot\``,
    );
    assert.strictEqual(
      refusal({ ...proof, nonce: 9 }).message,
      `The proof of the account ${proof.address} does not hold: the node wrote the nonce 9, and it gives 1. Do not trust this answer, and ask another node`,
    );
    const long = { ...proof.storageProof[0]!, key: `0x${"1".repeat(100_000)}` as Hex.Hex };
    assert.isBelow(refusal({ ...proof, storageProof: [long] }).message.length, 400);
    // the digits of these would take seconds to write
    const endless = 1n << 50_000_000n;
    for (const lie of [endless, -endless, 1n << 256n, -1n]) {
      assert.include(refusal({ ...proof, balance: lie }).message, "wrote the balance of more than");
      const [slot] = proof.storageProof;
      const { message } = refusal({ ...proof, storageProof: [{ ...slot!, value: lie }] });
      assert.include(message, "wrote the value of more than 32 bytes, and it gives 1");
    }
    for (const nonce of [1.5, Number.NaN, 2 ** 60]) {
      assert.include(refusal({ ...proof, nonce }).message, `wrote the nonce ${nonce}, and`);
    }
  });

  const [alone] = [addressOf(1)];
  const word = Bytes.fromDigits(NO_CODE, 2);
  const two = Uint8Array.of(2);
  it.each<[string, Rlp.Item]>([
    ["three fields", [two, two, word]],
    ["five fields", [two, two, word, word, two]],
    ["bytes", word],
    ["a leading zero", [Uint8Array.of(0, 2), two, word, word]],
    ["a balance of 33 bytes", [two, new Uint8Array(33).fill(1), word, word]],
    ["a short storage root", [two, two, two, word]],
    ["a short code hash", [two, two, word, two]],
    ["a list for a nonce", [[two], two, word, word]],
  ])("refuses a leaf that is no account: %s", (_, leaf) => {
    const { root, prove } = trie([[pathOf(alone), Rlp.encode(leaf)]]);
    const proof = {
      address: alone,
      nonce: 2,
      balance: 2n,
      codeHash: NO_CODE,
      storageHash: NO_CODE,
      accountProof: prove(pathOf(alone)),
      storageProof: [],
    };
    assert.include(refusal(proof, root).message, "its leaf holds no account");
  });

  it("refuses a node that nests lists deeper than a stack goes", () => {
    /** A branch, with the lists inside of it on the way to this path, and its hash. */
    const branch = (path: string) => {
      const node = listOf(
        ...Array.from({ length: 17 }, (_, digit) =>
          digit === Number.parseInt(path[0]!, 16) ? nested(10_000) : Uint8Array.of(0x80),
        ),
      );
      return { root: keccak256(node), nodes: [Hex.fromBytes(node)] };
    };
    const own = branch(pathOf(alone));
    const proof = {
      address: alone,
      nonce: 2,
      balance: 2n,
      codeHash: NO_CODE,
      storageHash: NO_CODE,
      accountProof: own.nodes,
      storageProof: [],
    };
    assert.include(refusal(proof, own.root).message, "its node 1 is not RLP");

    // the account holds, and the proof of its slot is such a node
    const [key, nonce] = [wordOf(0n), Uint8Array.of(2)];
    const slot = branch(pathOf(key));
    const account = Rlp.encode([nonce, nonce, Bytes.fromDigits(slot.root, 2), word]);
    const { root, prove } = trie([[pathOf(alone), account]]);
    const failure = refusal(
      {
        ...proof,
        storageHash: slot.root,
        accountProof: prove(pathOf(alone)),
        storageProof: [{ key, value: 1n, proof: slot.nodes }],
      },
      root,
    );
    assert.deepStrictEqual([failure.part, failure.key], ["storage", key]);
    assert.include(failure.message, "its node 1 is not RLP");
  });
});

describe("Eth.getProof", () => {
  const proof = proofs[3]!;
  const [zero, one] = [wordOf(0n), wordOf(1n)];
  const asked = proof.storageProof.filter(({ key }) => key === zero);
  const wire = Schema.encodeSync(Proof.schema)({ ...proof, storageProof: asked });
  /** What a node that answers this is taken for, asked about slot 0 of the account. */
  const answering = (answer: object, slots: ReadonlyArray<Hex.Hex> = ["0x0"]) =>
    Effect.exit(Eth.getProof(proof.address, slots, "latest")).pipe(
      Effect.provideService(Transport.Transport, {
        request: () => Effect.succeed({ ...wire, ...answer }),
      }),
    );
  const [slot] = wire.storageProof;
  const at = (key: string, value = "0x0") => ({ ...slot, key, value });

  it("is the method, with its schemas", () => {
    assert.strictEqual(Eth.getProof.method, "eth_getProof");
    assert.strictEqual(Eth.getProof.result, Proof.schema);
    const params = Schema.encodeSync(Eth.getProof.params)([proof.address, ["0x1"], "latest"]);
    assert.deepStrictEqual(params, [Address.checksum(proof.address), [one], "latest"]);
  });

  it.effect("sends nothing for an address in capitals: an answer has none", () =>
    Effect.gen(function* () {
      const capitals = `0x${proof.address.slice(2).toUpperCase()}` as Address.Address;
      const error = yield* Effect.flip(Eth.getProof(capitals, [], "latest")).pipe(
        Effect.provideService(Transport.Transport, {
          request: () => Effect.die("something was sent"),
        }),
      );
      assert.include(error, { _tag: "CodecError", on: "params" });
    }),
  );

  it.effect("takes the slots however they are written, and gives each in full", () =>
    Effect.gen(function* () {
      const upper = `0x${proof.address.slice(2).toUpperCase()}`;
      const asking = (answer: object, slots: ReadonlyArray<Hex.Hex>) =>
        Effect.map(answering(answer, slots), (exit) => {
          assert(Exit.isSuccess(exit));
          return exit.value.storageProof.map(({ key, value }) => [key, value]);
        });
      for (const key of ["0x", "0x0", zero]) {
        for (const own of ["0x", "0x0", zero] as const) {
          const given = yield* asking({ address: upper, storageProof: [at(key)] }, [own]);
          assert.deepStrictEqual(given, [[zero, 0n]]);
        }
      }
      const capitals = `0x${"AB".repeat(32)}` as const;
      for (const key of [capitals, capitals.toLowerCase()]) {
        const given = yield* asking({ storageProof: [at(key)] }, [capitals]);
        assert.deepStrictEqual(given, [[`0x${"ab".repeat(32)}`, 0n]]);
      }
    }),
  );

  // Besu up to 26.10.0 sorts the slots, writes them short, and gives one that is asked twice once
  it.effect(
    "gives one proof for each slot asked, in the order asked, whatever the order sent",
    () =>
      Effect.gen(function* () {
        const cases: ReadonlyArray<
          readonly [asked: ReadonlyArray<Hex.Hex>, sent: ReadonlyArray<string>]
        > = [
          [
            ["0x2", "0x1"],
            ["0x01", "0x02"],
          ],
          [
            ["0x8000", "0x10"],
            ["0x10", "0x8000"],
          ],
          [["0x0", "0x0"], ["0x0"]],
          [
            ["0x2", "0x1", zero, "0x1"],
            ["0x00", "0x01", "0x02"],
          ],
          [
            ["0x0", zero],
            ["0x0", "0x0"],
          ],
        ];
        for (const [asked, sent] of cases) {
          // the value of a slot is its own number
          const storageProof = sent.map((key) => at(key, `0x${BigInt(key).toString(16)}`));
          const exit = yield* answering({ storageProof }, asked);
          assert(Exit.isSuccess(exit));
          assert.deepStrictEqual(
            exit.value.storageProof.map(({ key, value }) => [key, value]),
            asked.map((key) => [wordOf(BigInt(key)), BigInt(key)]),
          );
        }
      }),
  );

  it.effect("refuses an answer about another account or other slots, though its proof holds", () =>
    Effect.gen(function* () {
      const other = Schema.encodeSync(Proof.schema)(getProof(addressOf(1), [0n]));
      const long = `0x1${"0".repeat(100_000)}`;
      const answers: ReadonlyArray<readonly [object, ReadonlyArray<Hex.Hex>, string]> = [
        [other, ["0x0"], `it is about the account ${addressOf(1)}, and ${proof.address} was asked`],
        [{ storageProof: [at(one)] }, ["0x0"], `it has the slot ${one}, which was not asked`],
        [{ storageProof: [slot, at(one)] }, ["0x0"], `it has the slot ${one}, which was not asked`],
        [{ storageProof: [at(long)] }, ["0x0"], `it has the slot ${long.slice(0, 100)}…, which`],
        [{ storageProof: [] }, ["0x0"], `it has not the slot ${zero}, which was asked`],
        [{ storageProof: [slot] }, ["0x0", "0x1"], `it has not the slot ${one}, which was asked`],
        [{}, [], `it has the slot ${zero}, which was not asked`],
      ];
      for (const [answer, slots, why] of answers) {
        const exit = yield* answering(answer, slots);
        assert(Exit.isFailure(exit));
        const error = Cause.squash(exit.cause) as CodecError.CodecError;
        assert.instanceOf(error, CodecError.CodecError);
        const { on, method, message, value, cause } = error;
        assert.deepStrictEqual([on, method], ["result", "eth_getProof"]);
        assert.include(message, why);
        // as every answer that is refused: what the node sent, and why Schema did not take it
        assert.deepStrictEqual(value, { ...wire, ...answer });
        assert.isTrue(Schema.isSchemaError(cause));
      }
    }),
  );

  it.effect("ends its span as it ends", () =>
    Effect.gen(function* () {
      const spans: Array<Tracer.Span> = [];
      const inner = yield* Effect.tracer;
      const tracer = Tracer.make({
        span: (options) => {
          const span = inner.span(options);
          spans.push(span);
          return span;
        },
      });
      yield* answering({ storageProof: [] }).pipe(Effect.withTracer(tracer));
      yield* answering({}).pipe(Effect.withTracer(tracer));
      const ends = spans.map(({ name, status }) => [
        name,
        status._tag === "Ended" && Exit.isSuccess(status.exit),
      ]);
      assert.deepStrictEqual(ends, [
        ["eth_getProof", false],
        ["eth_getProof", true],
      ]);
    }),
  );
});

// Recorded from Geth, on the test chain of the specification: the last block, and proofs there.
describe("Proof.verify of the answers of Geth", () => {
  const answer = (path: string): unknown => {
    const text = readFileSync(
      new URL(`../fixtures/execution-apis/${path}.io`, import.meta.url),
      "utf8",
    );
    const line = text.split("\n").find((line) => line.startsWith("<<"))!;
    return (JSON.parse(line.slice(3)) as { readonly result: unknown }).result;
  };
  const { stateRoot } = answer("eth_getBlockByNumber/get-latest") as Pick<Block.Block, "stateRoot">;

  it.each([
    ["get-account-proof-latest"],
    ["get-account-proof-missing-account"],
    ["get-account-proof-with-storage"],
    ["get-storage-proof-duplicate-keys"],
    ["get-storage-proof-key-empty"],
    ["get-storage-proof-key-short"],
    ["get-storage-proof-key-32-bytes"],
    ["get-storage-proof-key-two-encodings"],
  ])("%s", (name) => {
    const proof = Schema.decodeUnknownSync(Proof.schema)(answer(`eth_getProof/${name}`));
    assert.deepStrictEqual(outcome(proof, stateRoot), Exit.succeed(proof));
    assert.strictEqual(
      refusal({ ...proof, balance: proof.balance + 1n }, stateRoot).part,
      "account",
    );
  });
});
