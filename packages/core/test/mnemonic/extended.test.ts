import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { HDKey } from "@scure/bip32";
import { Effect, Redacted, Schema } from "effect";
import { HDKey as ViemKey, hdKeyToAccount } from "viem/accounts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { Hex, Signer } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { shifted } from "../../src/mnemonic/extended.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import { invalid, vectors } from "../fixtures/mnemonic/bip32.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import { residue } from "../harness/residue.ts";
import { bytesOf, given } from "./kit.ts";

const junk = "test test test test test test test test test test test junk";

/**
 * The phrase of the tests that look in memory. No other test has it: the files of a worker share
 * their memory, and what one of them left there of anvil's phrase would look like a leak.
 */
const own = "pet nephew thrive banana range advance rally owner crack gold trick amateur";
const RECEIVING = "m/44'/60'/0'/0";

const Index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 31 - 1 }));

/** What an effect fails with, once it is a `MnemonicError` with this reason. */
const refused = <A, R>(effect: Effect.Effect<A, Mnemonic.Error, R>, reason: string) =>
  Effect.map(Effect.flip(effect), (error) => {
    assert.strictEqual(error._tag, "MnemonicError");
    assert.strictEqual(error.reason._tag, reason, error.message);
    return error.message;
  });

/** The extended keys of a phrase at the path of the addresses. */
const receivingOf = Effect.fnUntraced(function* (phrase: string) {
  const seed = yield* Mnemonic.toSeed(yield* given(phrase, english));
  const xprv = yield* Mnemonic.xprv(seed, RECEIVING);
  return { seed, xprv, xpub: yield* Mnemonic.xpub(xprv) };
});
/** Those of anvil's phrase. */
const receiving = receivingOf(junk);

describe("extended keys", () => {
  it.effect.each(vectors)("the test vectors of BIP-32: the seed $seed", ({ seed, keys }) =>
    Effect.gen(function* () {
      for (const [path, xprv, xpub] of keys) {
        const made = yield* Mnemonic.xprv(Redacted.make(bytesOf(seed)), path);
        assert.strictEqual(Redacted.value(made), xprv, path);
        assert.strictEqual(yield* Mnemonic.xpub(made), xpub, path);
      }
    }),
  );

  it.effect.each(invalid)("%s: %s", ([text]) =>
    Effect.gen(function* () {
      // each is refused as either kind, and nothing of it is said
      const reads: ReadonlyArray<Effect.Effect<unknown, Mnemonic.Error>> = [
        Mnemonic.address(text, 0),
        Mnemonic.xpubAt(text, "m"),
        Mnemonic.xpub(Redacted.make(text)),
        Mnemonic.privateKeyAt(Redacted.make(text), "m"),
      ];
      for (const effect of reads) {
        const message = yield* refused(effect, "InvalidExtendedKey");
        assert.notInclude(message, text.slice(4, 20));
      }
    }),
  );

  it.effect.prop(
    "the addresses, the public keys and the private ones of viem, at any place of any seed",
    [
      Schema.Union([16, 64].map((size) => Hex.sized(size))).check(
        Schema.makeFilter((seed) => /[1-9a-f]/i.test(seed.slice(2))),
      ),
      Schema.Array(Schema.Tuple([Index, Schema.Boolean])).check(Schema.isMaxLength(3)),
      Schema.Array(Index).check(Schema.isMaxLength(2)),
      Index,
    ],
    ([given, above, below, index]) =>
      Effect.gen(function* () {
        const seed = bytesOf(given);
        const top = ["m", ...above.map(([at, hard]) => `${at}${hard ? "'" : ""}`)].join("/");
        const down = ["m", ...below].join("/");
        const theirs = ViemKey.fromMasterSeed(seed).derive(top);

        const xprv = yield* Mnemonic.xprv(Redacted.make(seed), top);
        assert.strictEqual(Redacted.value(xprv), theirs.privateExtendedKey);
        const xpub = yield* Mnemonic.xpub(xprv);
        assert.strictEqual(xpub, theirs.publicExtendedKey);

        const under = ViemKey.fromExtendedKey(xpub).derive(down);
        const lower = yield* Mnemonic.xpubAt(xpub, down);
        assert.strictEqual(lower, under.publicExtendedKey);

        const { address } = hdKeyToAccount(theirs, { path: `${down}/${index}` as "m/44'/60'/0" });
        assert.strictEqual(yield* Mnemonic.address(lower, index), address.toLowerCase());
        // and the key of that address, under the private one
        const key = yield* Mnemonic.privateKeyAt(xprv, `${down}/${index}`);
        const own = yield* Signer.address.pipe(Effect.provide(Signer.privateKey(key)));
        assert.strictEqual(own, address.toLowerCase());
      }),
    { arbitrary: { runs: 25 } },
  );

  it.effect("an address of the xpub is the account of the phrase at the same index", () =>
    Effect.gen(function* () {
      const { seed, xprv, xpub } = yield* receiving;
      for (const index of [0, 1, 19, 2 ** 31 - 1]) {
        const key = yield* Mnemonic.privateKey(seed, Mnemonic.path(index));
        const account = yield* Signer.address.pipe(Effect.provide(Signer.privateKey(key)));
        assert.strictEqual(yield* Mnemonic.address(xpub, index), account);
        const swept = yield* Mnemonic.privateKeyAt(xprv, `m/${index}`);
        assert.strictEqual(Redacted.value(swept), Redacted.value(key));
      }
      // the first account of anvil
      assert.strictEqual(
        yield* Mnemonic.address(xpub, 0),
        "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
      );
      // from the key of the account, as a hardware wallet exports it
      const account = yield* Mnemonic.xpub(yield* Mnemonic.xprv(seed, "m/44'/60'/0'"));
      assert.strictEqual(yield* Mnemonic.xpubAt(account, "m/0"), xpub);
      assert.strictEqual(yield* Mnemonic.xpubAt(xpub, "m"), xpub);
    }),
  );

  it.effect.each([-1, 0.5, 2 ** 31, 2 ** 31 + 1, 2 ** 53, Number.NaN, Number.POSITIVE_INFINITY])(
    "%s is no index",
    (index) =>
      Effect.gen(function* () {
        const { xpub } = yield* receiving;
        assert.strictEqual(
          yield* refused(Mnemonic.address(xpub, index), "InvalidPath"),
          `Expected an index from 0 to 2147483647, got ${index}`,
        );
      }),
  );

  it.effect("an index that is no number is refused, and is not repeated", () =>
    Effect.gen(function* () {
      const { xpub } = yield* receiving;
      const at = (index: unknown) =>
        refused(Mnemonic.address(xpub, index as number), "InvalidPath");
      assert.match(yield* at("7"), /got string$/);
      assert.match(yield* at(undefined), /got undefined$/);
      assert.match(yield* at(7n), /got bigint$/);
    }),
  );

  it.effect("a hardened path under a public key has a reason of its own", () =>
    Effect.gen(function* () {
      const { xpub, xprv } = yield* receiving;
      for (const path of ["m/0'", "m/1/2'/3"]) {
        assert.include(yield* refused(Mnemonic.xpubAt(xpub, path), "Hardened"), path);
        // the private one gives it
        yield* Mnemonic.privateKeyAt(xprv, path);
      }
      for (const path of ["", "0", "m/2147483648", "m/x"]) {
        yield* refused(Mnemonic.xpubAt(xpub, path), "InvalidPath");
        yield* refused(Mnemonic.privateKeyAt(xprv, path), "InvalidPath");
      }
    }),
  );

  it.effect("no key is deeper than 255", () =>
    Effect.gen(function* () {
      const { seed } = yield* receiving;
      const deep = yield* Mnemonic.xprv(seed, `m${"/0".repeat(254)}`);
      const xpub = yield* Mnemonic.xpub(deep);
      const last = yield* Mnemonic.xpubAt(xpub, "m/3");
      yield* Mnemonic.address(xpub, 3);
      yield* Mnemonic.privateKeyAt(deep, "m/3");
      assert.strictEqual(HDKey.fromExtendedKey(last).depth, 255);
      yield* refused(Mnemonic.address(last, 0), "InvalidPath");
      yield* refused(Mnemonic.xpubAt(xpub, "m/3/0"), "InvalidPath");
      yield* refused(Mnemonic.privateKeyAt(deep, "m/3/0"), "InvalidPath");
    }),
  );

  it.effect("a character that was changed is found, whichever it is", () =>
    Effect.gen(function* () {
      const { xpub } = yield* receiving;
      for (let at = 0; at < xpub.length; at += 7) {
        const other = xpub[at] === "2" ? "3" : "2";
        const text = `${xpub.slice(0, at)}${other}${xpub.slice(at + 1)}`;
        yield* refused(Mnemonic.address(text, 0), "InvalidExtendedKey");
      }
      // that of another network, and what is no key at all
      const versions = { private: 0x04358394, public: 0x043587cf };
      const { publicExtendedKey: test } = HDKey.fromMasterSeed(
        new Uint8Array(16).fill(1),
        versions,
      );
      assert.match(test, /^tpub/);
      const others = [test, "", "xpub", `${xpub} `, `${xpub}1`, `1${xpub}`];
      for (const text of [...others, xpub.replace(/.$/, "0")])
        yield* refused(Mnemonic.address(text, 0), "InvalidExtendedKey");
      // its length is looked at first: reading so many digits would take seconds
      const long = yield* refused(
        Mnemonic.address(`xpub${"z".repeat(100_000)}`, 0),
        "InvalidExtendedKey",
      );
      assert.match(long, /got 100004$/);
      // the version next to it is written with the same first letters
      const near = { private: 0x0488ade4, public: 0x0488b21f };
      const { publicExtendedKey: next } = HDKey.fromMasterSeed(new Uint8Array(16).fill(1), near);
      assert.match(next, /^xpub/);
      yield* refused(Mnemonic.address(next, 0), "InvalidExtendedKey");
      for (const value of [undefined, null, 7, {}])
        yield* refused(Mnemonic.address(value as never, 0), "InvalidExtendedKey");
    }),
  );

  it.effect("no secret is said: a private key given for a public one, or printed", () =>
    Effect.gen(function* () {
      const { xprv, xpub } = yield* receiving;
      const text = Redacted.value(xprv);
      assert.include(
        yield* refused(Mnemonic.address(text, 0), "InvalidExtendedKey"),
        "It is a secret",
      );
      assert.strictEqual(inspect(xprv), "<redacted:xprv>");
      const broken = text.replace(/.$/, text.endsWith("2") ? "3" : "2");
      const failures: ReadonlyArray<Effect.Effect<unknown, Mnemonic.Error>> = [
        Mnemonic.address(text, 0),
        Mnemonic.address(broken, 0),
        Mnemonic.xpub(Redacted.make(broken)),
        Mnemonic.privateKeyAt(xprv, "m/x"),
        Mnemonic.xpub(Redacted.make(xpub)),
      ];
      for (const failure of failures) {
        const seen = yield* observed(Effect.withSpan(failure, "read"));
        for (const secret of [text.slice(4, 24), xpub.slice(4, 24)])
          assert.notInclude(seen.written + seen.logs + seen.spans, secret);
      }
      const marked = yield* observed(Mnemonic.xpub(Redacted.make(`xprv${marker}`)));
      assertSealed(marked);
      const wiped = Redacted.make(text);
      Redacted.wipeUnsafe(wiped);
      yield* refused(Mnemonic.xpub(wiped), "InvalidExtendedKey");
    }),
  );

  it.effect("nor is a private key left in memory", () =>
    Effect.gen(function* () {
      const { seed, xprv } = yield* receivingOf(own);
      const root = HDKey.fromMasterSeed(Redacted.value(seed));
      const top = root.derive(RECEIVING);
      const secrets = [
        root,
        root.derive("m/44'"),
        root.derive("m/44'/60'/0'"),
        top,
        top.derive("m/7"),
        top.derive("m/7/1"),
      ];
      const broken = Redacted.value(xprv).replace(/.$/, "z");
      const works: ReadonlyArray<Effect.Effect<unknown, Mnemonic.Error>> = [
        Mnemonic.xprv(seed, RECEIVING),
        Mnemonic.xpub(xprv),
        Mnemonic.privateKeyAt(xprv, "m/7/1"),
        Effect.ignore(Mnemonic.privateKeyAt(xprv, `m${"/0".repeat(252)}`)),
        Effect.ignore(Mnemonic.xpub(Redacted.make(broken))),
      ];
      for (const work of works) {
        const { looked, left } = yield* residue(work);
        assert.isAbove(looked, 0);
        for (const { privateKey, chainCode } of secrets)
          assert.deepStrictEqual([left(privateKey!), left(chainCode!)], [0, 0]);
      }
    }),
  );

  // no key is known that leads there: it would be one in 2^127
  it("a public key and what is added to it make a key, below the order and not zero", () => {
    const scalar = (value: bigint) => bytesOf(`0x${value.toString(16).padStart(64, "0")}`);
    const { BASE } = secp256k1.Point;
    const three = BASE.multiply(3n);
    assert.isTrue(shifted(BASE, scalar(2n))?.equals(three));
    assert.isTrue(shifted(BASE, scalar(0n))?.equals(BASE));
    assert.isUndefined(shifted(BASE, scalar(Secp256k1.order - 1n)));
    assert.isUndefined(shifted(BASE, scalar(Secp256k1.order)));
    assert.isUndefined(shifted(BASE, scalar(2n ** 256n - 1n)));
  });

  it("the text is the one of an address: hex in lowercase", () => {
    const address = Effect.runSync(
      Effect.flatMap(receiving, ({ xpub }) => Mnemonic.address(xpub, 5)),
    );
    assert.isTrue(Hex.isHex(address));
    assert.strictEqual(address, address.toLowerCase());
  });
});
