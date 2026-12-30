/**
 * The vectors of the specification (its page on keys, and the one on the token of the relay): what
 * they give here is what every other implementation gives.
 */
import { assert, describe, it } from "@effect/vitest";
import { createCipheriv } from "node:crypto";
import { Redacted } from "effect";
import * as Cipher from "../../src/protocol/cipher.ts";
import * as Envelope from "../../src/protocol/envelope.ts";
import { bytes32, keyOf } from "../../src/protocol/hex.ts";
import * as Keys from "../../src/protocol/keys.ts";
import * as Token from "../../src/relay/token.ts";

const secretA = keyOf("1fb63fca5c6ac731246f2f069d3bc2454345d5208254aa8ea7bffc6d110c8862")!;
const publicA = "ff7a7d5767c362b0a17ad92299ebdb7831dcbd9a56959c01368c7404543b3342";
const secretB = keyOf("36bf507903537de91f5e573666eaa69b1fa313974f23b2b59645f20fea505854")!;
const publicB = "590c2c627be7af08597091ff80dd41f7fa28acd10ef7191d7e830e116d3a186a";
const shared = "0653ca620c7b4990392e1c53c4a51c14a2840cd20f0f1524cf435b17b6fe988c";
const topic = "2c03712132ad2f85adc472a2242e608d67bfecd4362d05012d69a89143fecd16";

const text = '{"id":1,"jsonrpc":"2.0","result":true}';
const iv = new TextEncoder().encode("qwecfaasdads");
const sealed =
  "AHF3ZWNmYWFzZGFkc3paHoQ96/mLAdanVxi17icRXq+jyrqXA8oDVga7rDQZBAUm6vopcmr1vE+7ZqjigTl22/wHYA==";

const hex = (key: Keys.Key) => Buffer.from(Redacted.value(key)).toString("hex");

describe("keys", () => {
  it("has the public key of a secret", () => {
    assert.strictEqual(Keys.pairOf(secretA).public, publicA);
    assert.strictEqual(Keys.pairOf(secretB).public, publicB);
  });

  it("gives both sides one key, and one topic", () => {
    const one = Keys.agree(secretA, bytes32(publicB)!)!;
    const other = Keys.agree(secretB, bytes32(publicA)!)!;
    assert.strictEqual(hex(one), shared);
    assert.strictEqual(hex(other), shared);
    assert.strictEqual(Keys.topicOf(one), topic);
  });

  it("gives none for a public key that would have anybody know it", () => {
    // the points of a small order on the curve (RFC 7748), as they are written: little-endian
    for (const low of [
      "00".repeat(32),
      `01${"00".repeat(31)}`,
      "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
      "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
      `ec${"ff".repeat(30)}7f`,
      `ed${"ff".repeat(30)}7f`,
      `ee${"ff".repeat(30)}7f`,
    ]) {
      assert.isUndefined(Keys.agree(secretA, bytes32(low)!), low);
    }
  });
});

describe("envelope", () => {
  const key = keyOf(shared)!;

  it("seals as the specification does, and opens what it seals", () => {
    assert.strictEqual(Envelope.sealWith(key, iv, text), sealed);
    assert.strictEqual(Envelope.open(key, sealed), text);
  });

  it("seals a text of any length as another implementation does", () => {
    const secret = Redacted.value(key);
    // around the blocks of the cipher (64 bytes) and of its tag (16), and the longest request
    for (const length of [0, 1, 15, 16, 17, 63, 64, 65, 255, 257, 399_000]) {
      const plain = new Uint8Array(length).map((_, place) => place * 7);
      const cipher = createCipheriv("chacha20-poly1305", secret, iv, { authTagLength: Cipher.TAG });
      const theirs = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
      assert.isTrue(theirs.equals(Cipher.seal(secret, iv, plain)), String(length));
      assert.isTrue(Buffer.from(plain).equals(Cipher.open(secret, iv, theirs)!), String(length));
    }
  });

  it("opens base64 of either alphabet, with its padding or not", () => {
    const url = sealed.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    assert.strictEqual(Envelope.open(key, url), text);
  });

  it("gives nothing for what this key did not seal", () => {
    const tampered = `${sealed.slice(0, 40)}${sealed[40] === "A" ? "B" : "A"}${sealed.slice(41)}`;
    assert.isUndefined(Envelope.open(key, tampered));
    assert.isUndefined(Envelope.open(secretA, sealed));
    assert.isUndefined(Envelope.open(key, sealed.slice(0, 24)));
    assert.isUndefined(Envelope.open(key, ""));
    assert.isUndefined(Envelope.open(key, "not base64 at all!"));
  });

  it("reads no envelope of another type: one is for sign-in, and one is not sealed", () => {
    const type1 =
      "Af96fVdnw2KwoXrZIpnr23gx3L2aVpWcATaMdARUOzNCcXdlY2ZhYXNkYWRzeloehD3r+YsB1qdXGLXuJxFer6PKupcDygNWBrusNBkEBSbq+ilyavW8T7tmqOKBOXbb/Adg";
    const type2 = "AnsiaWQiOjEsImpzb25ycGMiOiIyLjAiLCJyZXN1bHQiOnRydWV9";
    assert.isUndefined(Envelope.open(key, type1));
    assert.isUndefined(Envelope.open(key, type2));
  });

  it("tells two envelopes of one text apart, and one from itself never", () => {
    const again = Envelope.sealWith(key, new Uint8Array(12), text);
    assert.notStrictEqual(Envelope.markOf(again), Envelope.markOf(sealed));
    // however a relay writes it: it would count twice
    for (const written of [
      `${sealed.slice(0, 20)}\n${sealed.slice(20)}`,
      sealed.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
    ]) {
      const opened = Envelope.open(key, written);
      if (opened !== undefined) {
        assert.strictEqual(Envelope.markOf(written), Envelope.markOf(sealed));
      }
    }
  });
});

describe("the token of the relay", () => {
  const seed: Token.Seed = Redacted.make(
    bytes32("58e0254c211b858ef7896b00e3f36beeb13d568d47c6031c4218b87718061295")!,
  );

  it("is the one of the specification", () => {
    assert.strictEqual(
      Token.idOf(seed),
      "did:key:z6MkodHZwneVRShtaLf8JKYkxpDGp1vGZnpGmdBpX8M2exxH",
    );
    assert.strictEqual(
      Token.sign(seed, {
        audience: "wss://relay.walletconnect.org",
        subject: "c479fe5dc464e771e78b193d239a65b58d278cad1c34bfb0b5716e5bb514928e",
        now: 1656910097,
      }),
      [
        "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9",
        "eyJpc3MiOiJkaWQ6a2V5Ono2TWtvZEhad25lVlJTaHRhTGY4SktZa3hwREdwMXZHWm5wR21kQnBYOE0yZXh4SCIsInN1YiI6ImM0NzlmZTVkYzQ2NGU3NzFlNzhiMTkzZDIzOWE2NWI1OGQyNzhjYWQxYzM0YmZiMGI1NzE2ZTViYjUxNDkyOGUiLCJhdWQiOiJ3c3M6Ly9yZWxheS53YWxsZXRjb25uZWN0Lm9yZyIsImlhdCI6MTY1NjkxMDA5NywiZXhwIjoxNjU2OTk2NDk3fQ",
        "lV9WBz1j3uQvDlv8NFnzymGczKQMWFsSqaZdXs4cUwFepP5LVC2eYIHdGsYkiJfwJxNia3LghX20GBW09SuwBA",
      ].join("."),
    );
  });
});
