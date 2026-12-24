import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { type Frame, FrameTx, Prover } from "../../src/experimental.ts";
import { type Address, type Hash, type Hex } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { at, CHAIN, key } from "./node.ts";

const me = Effect.runSync(Prover.privateKey(key));
const sender = me.address;
const EXPIRY = "0x81413f0cf12e9b6a49b1d0439e081c577d57ffff" as Address.Address;
const gas: Frame.Gas = { execution: 30_000n, state: 0n };

const verify: Frame.Frame = {
  mode: "verify",
  approves: "both",
  atomic: false,
  value: 0n,
  data: "0x",
  gas,
};
const call: Frame.Frame = { ...verify, mode: "sender", approves: "nothing", target: at("a1") };
const expiry: Frame.Frame = {
  ...verify,
  approves: "nothing",
  target: EXPIRY,
  data: `0x${"00".repeat(8)}`,
};

/** A transaction every rule holds for, with something else in it. */
const transaction = (other: Partial<FrameTx.Unsigned> = {}): FrameTx.Unsigned => ({
  chainId: CHAIN,
  nonce: 0n,
  sender,
  proofs: [me],
  frames: [verify, call],
  maxFee: 10n ** 15n,
  maxPriorityFeePerGas: 1n,
  ...other,
});

const frames = (...frames: ReadonlyArray<Frame.Frame>) => transaction({ frames });
const proof = (other: Partial<Prover.Prover>) => transaction({ proofs: [{ ...me, ...other }] });

const zeros = (size: number): Hex.Hex => `0x${"00".repeat(size)}`;

/** What breaks each rule: the transaction, what is said of it, and the place of its frame. */
type Broken = readonly [
  what: string,
  transaction: FrameTx.Unsigned,
  message: RegExp,
  frame: number | undefined,
];
const broken = (<ReadonlyArray<readonly [string, FrameTx.Unsigned, RegExp, number?]>>[
  ["a chain id with a fraction", transaction({ chainId: 1.5 }), /^chainId is 1.5/],
  ["a negative nonce", transaction({ nonce: -1n }), /^nonce is -1/],
  ["the last nonce of 64 bits", transaction({ nonce: 2n ** 64n - 1n }), /64 bits, but the last$/],
  ["nonce keys", transaction({ nonceKeys: [0n] }), /has nonce keys/],
  ["a sender of 19 bytes", transaction({ sender: "0xaa" as Address.Address }), /^sender is/],
  ["a fee of 129 bits", transaction({ maxFee: 2n ** 128n }), /^maxFee is .*128 bits$/],
  ["a tip of 129 bits", transaction({ maxPriorityFeePerGas: 2n ** 128n }), /^maxPriority/],
  ["no frame at all", transaction({ proofs: [], frames: [] }), /has 0 frames/],
  ["65 frames", frames(...Array.from({ length: 64 }, () => call)), /has 65 frames/],
  ["two expiries", frames(expiry, expiry, verify), /more than one expiry/],
  [
    "a blob hash of another version",
    transaction({ blobVersionedHashes: [zeros(32) as Hash.Hash] }),
    /blobVersionedHashes/,
  ],
  ["a verifier that is no address", proof({ verifier: "0x" as Address.Address }), /verifier is/],
  ["a key that is an address", proof({ key: sender }), /^The proof at index 0: key takes 32/],
  ["a key of 65 bytes", proof({ key: `0x${"11".repeat(65)}` }), /key takes 32 to 64/],
  ["the key of nobody", proof({ key: zeros(32) }), /key is zero/],
  ["a proof of a negative length", proof({ length: -1 }), /length is -1/],
  ["a proof longer than 4 bytes say", proof({ length: 2 ** 32 }), /it takes 4 bytes/],
  ["a limit past 64 bits", proof({ gas: 2n ** 64n }), /gas is/],
  ["a mode of a later text", frames({ ...call, mode: "0x4" }), /its mode is 0x4/, 0],
  ["flags of a later text", frames(verify, { ...call, flags: 8n }), /the bits 8/, 1],
  ["a target that is no address", frames({ ...call, target: "0x12" as Address.Address }), /ta/, 0],
  ["a value of 257 bits", frames({ ...call, value: 2n ** 256n }), /value is/, 0],
  ["ether from a verify frame", frames({ ...verify, value: 1n }), /only a "sender" frame/, 0],
  ["ether from the entry point", frames({ ...call, mode: "default", value: 1n }), /only a/, 0],
  ["data of half a byte", frames({ ...call, data: "0x123" }), /whole bytes/, 0],
  ["a limit past 64 bits", frames({ ...call, gas: { ...gas, state: 2n ** 64n } }), /gas\.s/, 0],
  [
    "another account that says who sends",
    frames({ ...verify, target: at("a1") }),
    /only the account that sends/,
    0,
  ],
  [
    "another account that says who sends, and not who pays",
    frames({ ...verify, approves: "execution", target: at("a1") }),
    /only the account that sends/,
    0,
  ],
  ["a verify frame in a batch", frames({ ...verify, atomic: true }, call), /cannot be/, 0],
  ["a batch with no end", frames(verify, { ...call, atomic: true }), /no frame follows/, 1],
  ["a verify frame after a batch", frames({ ...call, atomic: true }, verify), /no batch/, 0],
  [
    "an approval inside a batch",
    frames({ ...call, atomic: true, approves: "payment" }, call),
    /inside a batch/,
    0,
  ],
  [
    "an approval that ends a batch",
    frames({ ...call, atomic: true }, { ...call, approves: "payment" }),
    /inside a batch/,
    1,
  ],
  ["an expiry of 4 bytes", frames({ ...expiry, data: zeros(4) }), /it is an expiry/, 0],
  ["an expiry that approves", frames({ ...expiry, approves: "payment" }), /it is an expiry/, 0],
  [
    "more execution than a block lets one have",
    frames({ ...call, gas: { execution: 16_777_216n, state: 0n } }),
    /16777216 is the most/,
  ],
  [
    "more gas in all than 32 bits say",
    frames({ ...call, gas: { execution: 0n, state: 4_294_967_295n } }),
    /4294967295 is the most/,
  ],
]).map(([what, transaction, message, frame]): Broken => [what, transaction, message, frame]);

describe("FrameTx.check", () => {
  it("gives back what every rule holds for", () => {
    for (const each of [
      transaction(),
      transaction({ proofs: [] }),
      transaction({ proofs: [me], frames: [] }),
      transaction({ nonce: 2n ** 64n - 2n, maxFee: 2n ** 128n - 1n }),
      transaction({ blobVersionedHashes: [`0x01${"00".repeat(31)}` as Hash.Hash] }),
      frames(expiry, verify, { ...call, value: 2n ** 256n - 1n }),
      frames(...Array.from({ length: 63 }, () => call)),
      frames({ ...call, atomic: true }, { ...call, atomic: true }, { ...call, mode: "default" }),
      frames({ ...verify, approves: "payment", target: at("a2") }, call),
      frames({ ...verify, approves: "execution", target: sender }, call),
      // no bit is set: these are the flags of a frame that has none
      frames(verify, { ...call, flags: 0n }),
      // what is left of the greatest execution once the rest is paid
      frames({ ...call, gas: { execution: 16_760_000n, state: 4_278_000_000n } }),
    ]) {
      assert.strictEqual(ok(FrameTx.checkResult(each)), each);
    }
  });

  it.each(broken)("refuses %s", (_, refused, message, frame) => {
    const checked = FrameTx.checkResult(refused);
    assert.isTrue(Result.isFailure(checked));
    if (Result.isSuccess(checked)) return;
    assert.strictEqual(checked.failure._tag, "FrameTxInvalid");
    assert.match(checked.failure.message, message);
    assert.strictEqual(checked.failure.frame, frame);
    // and nothing that is refused is hashed
    assert.isTrue(Result.isFailure(FrameTx.hashResult(refused)));
  });

  it("refuses a message of zeros, which would stand for the hash, and a proof that is no hex", () => {
    const made: FrameTx.Proof = { ...me, message: 32, proof: `0x${"11".repeat(65)}` };
    const signed = (other: Partial<FrameTx.Proof>): FrameTx.Signed => ({
      ...transaction(),
      proofs: [{ ...made, ...other }],
    });
    assert.isTrue(Result.isSuccess(FrameTx.serializeResult(signed({}))));
    assert.isTrue(
      Result.isSuccess(FrameTx.serializeResult(signed({ message: `0x${"22".repeat(33)}` }))),
    );
    for (const refused of [
      signed({ message: zeros(32) }),
      signed({ message: zeros(40) }),
      signed({ message: "0x22" }),
      signed({ message: zeros(16) }),
      signed({ proof: "0x1" }),
    ]) {
      assert.isTrue(Result.isFailure(FrameTx.serializeResult(refused)));
    }
  });
});
