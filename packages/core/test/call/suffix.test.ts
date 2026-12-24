import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import {
  Abi,
  AbiError,
  type Address,
  Call,
  Deploy,
  Fn,
  Hash,
  Hex,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Probe, Token } from "../contract/definitions.ts";
import { onChain, scripted } from "../tx/kit.ts";
import * as FakeReader from "./fakeReader.ts";
import { echo, TOKEN } from "./reads.ts";

const bob = `0x${"b0".repeat(20)}` as Address.Address;
const MARKER = "80218021802180218021802180218021";

/** The suffix of `baseapp`: the example of ERC-8021. */
const BASEAPP: Hex.Hex = `0x62617365617070070080218021802180218021802180218021`;
/** The suffix of `baseapp` and `morpho`, as `ox` writes it. */
const BOTH: Hex.Hex = `0x626173656170702c6d6f7270686f0e0080218021802180218021802180218021`;

const transfer = Token.transfer(bob, 2n);
const after = (data: Hex.Hex, ...more: ReadonlyArray<Hex.Hex>) =>
  [data, ...more.map((bytes) => bytes.slice(2))].join("");

describe("Call.attribution", () => {
  it.effect(
    "writes the codes as ERC-8021 does: their text, its length, the schema, the marker",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* Call.attribution(["baseapp"]), BASEAPP);
        assert.strictEqual(yield* Call.attribution(["baseapp", "morpho"]), BOTH);
      }),
  );

  it.effect("the length is one byte: 255 characters are the most", () =>
    Effect.gen(function* () {
      const most = yield* Call.attribution(["a".repeat(127), "b".repeat(127)]);
      assert.strictEqual(most.slice(-36), `ff00${MARKER}`);
      assert.strictEqual(yield* Effect.map(Call.attribution(["a"]), Hex.size), 19);
      const error = yield* Effect.flip(Call.attribution(["a".repeat(128), "b".repeat(127)]));
      assert.instanceOf(error, AbiError.AbiError);
    }),
  );

  it.effect("takes every printable character but the comma", () =>
    Effect.gen(function* () {
      for (let code = 0; code < 256; code++) {
        const taken = yield* Effect.result(Call.attribution([`a${String.fromCharCode(code)}`]));
        const printable = code >= 0x20 && code < 0x7f && code !== 0x2c;
        assert.strictEqual(Result.isSuccess(taken), printable, `character ${code}`);
      }
    }),
  );

  it.effect("fails on no code, an empty one, or one that is two", () =>
    Effect.gen(function* () {
      for (const codes of [[], [""], ["my-app", ""], ["my,app"]]) {
        const error = yield* Effect.flip(Call.attribution(codes));
        assert.instanceOf(error, AbiError.AbiError);
        assert.include(error.message, JSON.stringify(codes));
      }
    }),
  );
});

describe("Call.suffix", () => {
  it.effect("puts the bytes after the calldata, and leaves the rest and the call given", () =>
    Effect.gen(function* () {
      const plain = Token(TOKEN).transfer(bob, 2n);
      const before = yield* Call.encode(plain);
      const said = yield* Call.encode(plain.pipe(Call.suffix(BASEAPP)));
      assert.deepStrictEqual(said, { ...before, data: after(before.data, BASEAPP) as Hex.Hex });
      assert.deepStrictEqual(yield* Call.encode(plain), before);
    }),
  );

  it.effect("on a function at an address, on raw bytes, and on ether alone", () =>
    Effect.gen(function* () {
      const suffix = Call.suffix(BASEAPP);
      const data = yield* Fn.encode(transfer);
      const encoded = (call: Call.Call<any, any>) =>
        Effect.map(Call.encode(call), (bytes) => bytes.data);
      assert.strictEqual(
        yield* encoded(suffix({ to: TOKEN, data: transfer })),
        after(data, BASEAPP),
      );
      assert.strictEqual(yield* encoded(suffix({ to: TOKEN, data })), after(data, BASEAPP));
      assert.strictEqual(
        yield* encoded(suffix(Call.raw({ to: TOKEN, data }))),
        after(data, BASEAPP),
      );
      const pay: Call.Call = { to: bob, value: 5n };
      assert.deepStrictEqual(suffix(pay), { ...pay, data: BASEAPP });
    }),
  );

  it.effect(
    "the data taken out of the call keeps them: a call made again from it says the same",
    () =>
      Effect.gen(function* () {
        const { data } = Token(TOKEN).transfer(bob, 2n).pipe(Call.suffix(BASEAPP));
        const expected = after(yield* Fn.encode(transfer), BASEAPP);
        assert.strictEqual(yield* Fn.encode(data), expected);
        assert.strictEqual((yield* Call.encode(data.at(TOKEN))).data, expected);
      }),
  );

  it.effect("before or after `Tx.value`", () =>
    Effect.gen(function* () {
      const pay = Probe(TOKEN).pay();
      const one = yield* Call.encode(pay.pipe(Tx.value(5n), Call.suffix(BASEAPP)));
      assert.deepStrictEqual(one, {
        to: TOKEN,
        value: 5n,
        data: after(yield* Fn.encode(Probe.pay()), BASEAPP) as Hex.Hex,
      });
      assert.deepStrictEqual(yield* Call.encode(pay.pipe(Call.suffix(BASEAPP), Tx.value(5n))), one);
    }),
  );

  it("a deployment is left as it is: its constructor would read them", () => {
    const deployment = { data: "0x6000" as Hex.Hex };
    assert.strictEqual(Call.suffix(BASEAPP)(deployment), deployment);
  });

  it.effect("so is one through the factory: its address would be another one", () =>
    Effect.gen(function* () {
      const deployment = Deploy.make()("0x6001", { inputs: [Abi.uint256] })(5n).pipe(
        Deploy.deterministic(Hash.keccak256Utf8("v1")),
      );
      const suffixed = deployment.pipe(Call.suffix(BASEAPP));
      assert.strictEqual(suffixed, deployment);
      assert.strictEqual(yield* Deploy.address(suffixed), yield* Deploy.address(deployment));
    }),
  );

  it.effect("the same codes twice are written once, on each kind of data", () =>
    Effect.gen(function* () {
      const twice = <C extends Call.Call<any, any>>(call: C) =>
        Effect.map(
          Call.encode(Call.suffix(BASEAPP)(Call.suffix(BASEAPP)(call))),
          (bytes) => bytes.data,
        );
      const data = yield* Fn.encode(transfer);
      assert.strictEqual(yield* twice({ to: TOKEN, data: transfer }), after(data, BASEAPP));
      assert.strictEqual(yield* twice({ to: TOKEN, data }), after(data, BASEAPP));
      assert.strictEqual(yield* twice({ to: bob, value: 1n }), BASEAPP);
    }),
  );

  it.effect("other codes come after, and so do bytes that are no codes, as often as said", () =>
    Effect.gen(function* () {
      const data = yield* Fn.encode(transfer);
      const said = (...suffixes: ReadonlyArray<Hex.Hex>) =>
        Effect.map(
          Call.encode(
            suffixes.reduce((call, bytes) => Call.suffix(bytes)(call), {
              to: TOKEN,
              data: transfer,
            }),
          ),
          (bytes) => bytes.data,
        );
      assert.strictEqual(yield* said(BASEAPP, BOTH), after(data, BASEAPP, BOTH));
      assert.strictEqual(yield* said("0xaa", "0xaa"), after(data, "0xaa", "0xaa"));
    }),
  );

  it.effect("a read is still a read, and asks with them", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => `0x${"07".padStart(64, "0")}`);
      const answer = yield* echo(7n).at(TOKEN).pipe(Call.suffix(BASEAPP), reader.provide);
      assert.strictEqual(answer, 7n);
      assert.deepStrictEqual(
        reader.requests.map((request) => request.data),
        [after(yield* Fn.encode(echo(7n)), BASEAPP)],
      );
    }),
  );

  it("two calls that differ by them have two keys, and one call has one", () => {
    const call = Token(TOKEN).transfer(bob, 2n);
    const [one, two] = [BASEAPP, BOTH].map((bytes) => Call.key(call.pipe(Call.suffix(bytes))));
    assert.notStrictEqual(one, Call.key(call));
    assert.notStrictEqual(one, two);
    assert.strictEqual(one, Call.key(Token(TOKEN).transfer(bob, 2n).pipe(Call.suffix(BASEAPP))));
  });

  it("is printed with the call, and not with one that has none", () => {
    const call = Token(TOKEN).transfer(bob, 2n);
    assert.include(inspect(call.pipe(Call.suffix(BASEAPP)), { depth: Infinity }), BASEAPP);
    assert.notInclude(inspect(call, { depth: Infinity }), "suffix");
  });

  // What the guide says for an app: a wallet that can put the codes itself is asked to, since
  // only it knows where they go in what a smart account sends, and any other signer sends calls
  // that have them.
  const takesSuffix = Schema.is(
    Schema.Struct({ dataSuffix: Schema.Struct({ supported: Schema.Literal(true) }) }),
  );
  const send = <C extends Call.Call<any, any, any>>(calls: ReadonlyArray<C>) =>
    Effect.gen(function* () {
      const { all } = yield* Signer.capabilities();
      return yield* takesSuffix(all)
        ? Tx.submit(calls, { capabilities: { dataSuffix: { value: BASEAPP } } })
        : Tx.submit(calls.map(Call.suffix(BASEAPP)));
    });

  for (const [name, all] of [
    [
      "a wallet that puts them itself is given them once, beside the calls",
      { dataSuffix: { supported: true } },
    ],
    ["any other signer is given them once, in each call", {}],
  ] as const) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const signer = scripted({
          capabilities: () => Effect.succeed({ atomic: "supported", unattended: false, all }),
          submit: () =>
            Effect.succeed({
              _tag: "Transactions",
              hashes: [`0x${"11".repeat(32)}`],
              from: bob,
              chainId: 1,
            }),
        });
        yield* send([
          { to: TOKEN, data: transfer },
          { to: bob, value: 5n },
        ]).pipe(signer.provide, onChain(1));
        const [asked] = signer.asked.submits;
        const data = yield* Fn.encode(transfer);
        const wallet = "dataSuffix" in all;
        assert.deepStrictEqual(
          asked?.calls.map((call) => call.data),
          wallet ? [data, "0x"] : [after(data, BASEAPP) as Hex.Hex, BASEAPP],
        );
        assert.deepStrictEqual(
          asked?.capabilities,
          wallet ? { dataSuffix: { value: BASEAPP } } : undefined,
        );
      }),
    );
  }
});
