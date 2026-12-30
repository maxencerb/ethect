import { randomBytes } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import {
  createPublicClient,
  custom,
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
} from "viem";
import { namehash, packetToBytes, toCoinType } from "viem/ens";
import { bytesToHex } from "viem";
import { Address, Call, type Hex, Revert, TransportError } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { coins } from "./coins.ts";
import * as Names from "./names.ts";

const resolverAbi = parseAbi([
  "function addr(bytes32 node) view returns (address)",
  "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
  "function text(bytes32 node, string key) view returns (string)",
]);

const VITALIK = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045" as Address.Address;
const address = (value: Hex.Hex) => encodeAbiParameters([{ type: "address" }], [value]);
const bytes = (value: Hex.Hex) => encodeAbiParameters([{ type: "bytes" }], [value]);
const text = (value: string) => encodeAbiParameters([{ type: "string" }], [value]);

/** Runs a lookup over names whose reader always answers `answer`. */
const lookup = <A, E>(
  effect: Effect.Effect<A, E, Ens.Ens>,
  answer: Parameters<typeof Names.make>[0]["answer"],
) => {
  const names = Names.make({ answer });
  return Effect.map(Effect.result(Effect.provide(effect, names.layer)), (result) => ({
    result,
    requests: names.requests,
  }));
};

/** What a lookup failed with. */
const failed = <A, E>(effect: Effect.Effect<A, E, Ens.Ens>, answer: Hex.Hex) =>
  Effect.flip(Effect.provide(effect, Names.make({ answer: () => answer }).layer));

describe("a lookup is one read of the Universal Resolver", () => {
  it.effect("an address: resolveWithGateways(name, addr(node), the batch left to the client)", () =>
    Effect.gen(function* () {
      const { result, requests } = yield* lookup(Ens.address("Vitalik.ETH"), () =>
        Names.resolved(address(VITALIK)),
      );
      assert.deepStrictEqual(result, Result.succeed(Option.some(VITALIK)));
      // the name is normalised first, and the call is the one viem makes for it
      const data = encodeFunctionData({
        abi: Names.universal,
        functionName: "resolveWithGateways",
        args: [
          bytesToHex(packetToBytes("vitalik.eth")),
          encodeFunctionData({
            abi: resolverAbi,
            functionName: "addr",
            args: [namehash("vitalik.eth")],
          }),
          ["x-batch-gateway:true"],
        ],
      });
      assert.deepStrictEqual(requests, [
        { to: Names.UNIVERSAL, data, block: "latest", batch: true, follow: false },
      ]);
    }),
  );

  it.effect("is told nothing by the read options piped around it: its read leaves as it is", () =>
    Effect.gen(function* () {
      const answer = () => Names.resolved(address(VITALIK));
      const { requests: plain } = yield* lookup(Ens.address("vitalik.eth"), answer);
      const piped = Ens.address("vitalik.eth").pipe(
        Call.block(5n),
        Call.from(VITALIK),
        Call.gas(100_000n),
        Call.stateOverride({ [VITALIK]: { balance: 1n } }),
        Call.blockOverride({ number: 5n }),
        Call.unbatched,
      );
      const { result, requests } = yield* lookup(piped, answer);
      assert.deepStrictEqual(result, Result.succeed(Option.some(VITALIK)));
      assert.lengthOf(requests, 1);
      // the whole request, as the reader gets it: at the latest block, free to join a batch
      assert.deepStrictEqual(requests, plain);
      assert.deepStrictEqual(Object.keys(requests[0]!).sort(), [
        "batch",
        "block",
        "data",
        "follow",
        "to",
      ]);
      assert.strictEqual(requests[0]!.block, "latest");
      assert.isTrue(requests[0]!.batch);
    }),
  );

  it.effect("a text record: resolveWithGateways(name, text(node, key))", () =>
    Effect.gen(function* () {
      const { result, requests } = yield* lookup(Ens.text("vitalik.eth", "url"), () =>
        Names.resolved(text("https://vitalik.ca")),
      );
      assert.deepStrictEqual(result, Result.succeed(Option.some("https://vitalik.ca")));
      const record = encodeFunctionData({
        abi: resolverAbi,
        functionName: "text",
        args: [namehash("vitalik.eth"), "url"],
      });
      assert.isTrue(requests[0]!.data.includes(record.slice(2)));
    }),
  );

  it.effect("a primary name: reverseWithGateways(address, 60)", () =>
    Effect.gen(function* () {
      const { result, requests } = yield* lookup(Ens.name(VITALIK), () =>
        Names.reversed("vitalik.eth"),
      );
      assert.deepStrictEqual(result, Result.succeed(Option.some("vitalik.eth")));
      const data = encodeFunctionData({
        abi: Names.universal,
        functionName: "reverseWithGateways",
        args: [VITALIK, 60n, ["x-batch-gateway:true"]],
      });
      assert.deepStrictEqual(requests, [
        { to: Names.UNIVERSAL, data, block: "latest", batch: true, follow: false },
      ]);
    }),
  );

  it.effect(
    "it is read at the latest block of its own chain, whatever block the program reads at",
    () =>
      Effect.gen(function* () {
        const { requests } = yield* lookup(
          Call.block(19_000_000n)(Ens.address("vitalik.eth")),
          () => Names.resolved(address(VITALIK)),
        );
        assert.strictEqual(requests[0]!.block, "latest");
      }),
  );

  it.effect("ten lookups made together are ten reads that a reader may merge", () =>
    Effect.gen(function* () {
      const names = Names.make({ answer: () => Names.resolved(address(VITALIK)) });
      const all = Array.from({ length: 10 }, (_, index) => Ens.address(`name${index}.eth`));
      yield* Effect.provide(Effect.all(all, { concurrency: "unbounded" }), names.layer);
      assert.strictEqual(names.requests.length, 10);
      assert.isTrue(names.requests.every((request) => request.batch));
      assert.deepStrictEqual(names.asked, []);
    }),
  );
});

describe("no answer is none", () => {
  const none = Result.succeed(Option.none());
  const name = bytesToHex(packetToBytes("nobody.eth"));

  it.effect.each([
    ["the name has no resolver", { errorName: "ResolverNotFound", args: [name] }],
    ["its resolver is no contract", { errorName: "ResolverNotContract", args: [name, VITALIK] }],
    [
      "its resolver does not know the record",
      { errorName: "UnsupportedResolverProfile", args: ["0x3b3b57de"] },
    ],
    ["its resolver reverts", { errorName: "ResolverError", args: ["0x"] }],
    ["a gateway refuses the lookup", { errorName: "HttpError", args: [404, "not found"] }],
  ] as const)("%s", ([, error]) =>
    Effect.gen(function* () {
      const answer = () => Names.reverting({ abi: Names.universal, ...error } as never);
      for (const effect of [Ens.address("nobody.eth"), Ens.text("nobody.eth", "url")]) {
        assert.deepStrictEqual((yield* lookup(effect, answer)).result, none);
      }
      assert.deepStrictEqual((yield* lookup(Ens.avatar("nobody.eth"), answer)).result, none);
    }),
  );

  it.effect("the primary name does not point back", () =>
    Effect.gen(function* () {
      const { result } = yield* lookup(Ens.name(VITALIK), () =>
        Names.reverting({
          abi: Names.universal,
          errorName: "ReverseAddressMismatch",
          args: ["vitalik.eth", "0x00000000000000000000000000000000000000aa"],
        }),
      );
      assert.deepStrictEqual(result, none);
    }),
  );

  it.effect("the record is empty", () =>
    Effect.gen(function* () {
      const answers = {
        "the resolver returned nothing": [Ens.address("a.eth"), Names.resolved("0x")],
        "the zero address": [Ens.address("a.eth"), Names.resolved(address(`0x${"00".repeat(20)}`))],
        "no bytes for a chain": [Ens.address("a.eth", { chainId: 1 }), Names.resolved(bytes("0x"))],
        "zero bytes for a chain": [
          Ens.address("a.eth", { chainId: 1 }),
          Names.resolved(bytes(`0x${"00".repeat(20)}`)),
        ],
        "an empty text": [Ens.text("a.eth", "url"), Names.resolved(text(""))],
        "an empty primary name": [Ens.name(VITALIK), Names.reversed("")],
      } as const;
      for (const [what, [effect, answer]] of Object.entries(answers)) {
        assert.deepStrictEqual((yield* lookup(effect, () => answer)).result, none, what);
      }
    }),
  );

  it.effect("a primary name that is not normalised only looks like a name", () =>
    Effect.gen(function* () {
      // a capital, a letter of another script, a character that does not show, an address
      for (const primary of [
        "Vitalik.eth",
        "vit\u0430lik.eth",
        "vitalik\u200b.eth",
        "a..eth",
        VITALIK,
      ]) {
        const { result } = yield* lookup(Ens.name(VITALIK), () => Names.reversed(primary));
        assert.deepStrictEqual(result, none, primary);
      }
    }),
  );
});

describe("a chain", () => {
  const BASE = 8453;
  /** The call of a resolver a lookup asks for on a chain, given the coin type viem computes for it. */
  const recordOn = (chainId: number) =>
    encodeFunctionData({
      abi: resolverAbi,
      functionName: "addr",
      args: [namehash("a.eth"), toCoinType(chainId)],
    });

  it.effect("asks for addr(node, coinType), and reads the twenty bytes it answers", () =>
    Effect.gen(function* () {
      const { result, requests } = yield* lookup(Ens.address("a.eth", { chainId: BASE }), () =>
        Names.resolved(bytes(VITALIK)),
      );
      assert.deepStrictEqual(result, Result.succeed(Option.some(VITALIK)));
      assert.isTrue(requests[0]!.data.includes(recordOn(BASE).slice(2)));
    }),
  );

  it.effect(
    "is known to a resolver by its coin type: 60 for Ethereum, 0x80000000 + its id for any other",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(toCoinType(1), 60n);
        assert.strictEqual(toCoinType(BASE), BigInt(0x80000000 + BASE));
        // every chain id there is, at its edges and in between, as viem's `toCoinType` has it
        for (const chainId of [0, 1, 2, 10, 137, BASE, 42_161, 11_155_111, 2 ** 31 - 1]) {
          const { requests } = yield* lookup(Ens.address("a.eth", { chainId }), () =>
            Names.resolved(bytes(VITALIK)),
          );
          assert.isTrue(requests[0]!.data.includes(recordOn(chainId).slice(2)), `chain ${chainId}`);
        }
      }),
  );

  it.effect(
    "without one, the address is asked for with addr(node), and the name for Ethereum",
    () =>
      Effect.gen(function* () {
        const plain = encodeFunctionData({
          abi: resolverAbi,
          functionName: "addr",
          args: [namehash("a.eth")],
        });
        const asked = yield* lookup(Ens.address("a.eth"), () => Names.resolved(address(VITALIK)));
        assert.isTrue(asked.requests[0]!.data.includes(plain.slice(2)));
        // the same primary name is asked for with no chain and with chain 1
        const reverse = (options?: { chainId: number }) =>
          Effect.map(
            lookup(Ens.name(VITALIK, options), () => Names.reversed("vitalik.eth")),
            ({ requests }) => requests[0]!.data,
          );
        assert.strictEqual(yield* reverse(), yield* reverse({ chainId: 1 }));
      }),
  );

  it.effect("reads an address answered bare: twenty bytes, or a word", () =>
    Effect.gen(function* () {
      const word = address(VITALIK);
      for (const answer of [VITALIK, word, word.toUpperCase().replace("0X", "0x") as Hex.Hex]) {
        const { result } = yield* lookup(Ens.address("a.eth", { chainId: BASE }), () =>
          Names.resolved(answer),
        );
        assert.deepStrictEqual(result, Result.succeed(Option.some(VITALIK)));
      }
    }),
  );

  it.effect("an address in any other number of bytes is no record", () =>
    Effect.gen(function* () {
      // twenty-two bytes, the first two of them zero
      const answer = Names.resolved(`0x0000${VITALIK.slice(2)}`);
      const error = yield* failed(Ens.address("a.eth", { chainId: BASE }), answer);
      assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
    }),
  );

  it.effect("is of the primary name too", () =>
    Effect.gen(function* () {
      const { requests } = yield* lookup(Ens.name(VITALIK, { chainId: BASE }), () =>
        Names.reversed("vitalik.eth"),
      );
      const data = encodeFunctionData({
        abi: Names.universal,
        functionName: "reverseWithGateways",
        args: [VITALIK, toCoinType(BASE), ["x-batch-gateway:true"]],
      });
      assert.strictEqual(requests[0]!.data, data);
    }),
  );

  it.effect("that is no chain id is refused by its name, and nothing is read", () =>
    Effect.gen(function* () {
      for (const chainId of [-1, 1.5, 2 ** 31, 2 ** 32, Number.NaN, Number.POSITIVE_INFINITY]) {
        for (const effect of [Ens.address("a.eth", { chainId }), Ens.name(VITALIK, { chainId })]) {
          const { result, requests } = yield* lookup(effect, () => Effect.die("nothing is read"));
          assert.strictEqual(result._tag, "Failure");
          const { _tag, reason, message } = (result as { failure: Ens.Error }).failure;
          assert.deepStrictEqual(
            { _tag, reason, message },
            {
              _tag: "EnsError",
              reason: { _tag: "Resolver" },
              message: `${chainId} is not a chain id: one is a whole number from 0 to 2147483647`,
            },
          );
          assert.deepStrictEqual(requests, []);
        }
      }
    }),
  );
});

describe("a coin type", () => {
  const bitcoin = (name: string) => Ens.address(name, { coinType: 0n });
  const SCRIPT = "0x76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac";
  /** What the resolver is asked with, as viem writes it. */
  const recordOf = (coinType: bigint, name = "a.eth") =>
    encodeFunctionData({
      abi: resolverAbi,
      functionName: "addr",
      args: [namehash(name), coinType],
    });
  /** A coin type or a name that is refused before anything is read. */
  const refused = (effect: Effect.Effect<unknown, unknown, Ens.Ens>) =>
    Effect.gen(function* () {
      const { result, requests } = yield* lookup(effect, () => Effect.die("nothing is read"));
      assert.deepStrictEqual(requests, []);
      const { reason, message } = (result as { failure: Ens.Error }).failure;
      return { reason: reason._tag, message };
    });

  it.effect("asks for addr(node, coinType) in one read, and gives the bytes of the standard", () =>
    Effect.gen(function* () {
      for (const { coinType, text, onchain } of coins) {
        const { result, requests } = yield* lookup(Ens.address("a.eth", { coinType }), () =>
          Names.resolved(bytes(onchain)),
        );
        assert.deepStrictEqual(result, Result.succeed(Option.some(onchain)), text);
        assert.lengthOf(requests, 1);
        assert.isTrue(requests[0]!.data.includes(recordOf(coinType).slice(2)), text);
      }
    }),
  );

  it.effect("the request and the answer are those of viem, for any coin and any bytes", () =>
    Effect.gen(function* () {
      const random = (below: number) => Math.floor(Math.random() * below);
      for (let run = 0; run < 200; run++) {
        const name = `n${random(1e9).toString(36)}.eth`;
        // the edges of the range, and in between
        const coinType = [0n, 1n, 59n, 61n, 501n, 2n ** 31n - 1n][run] ?? BigInt(random(2 ** 31));
        if (coinType === 60n) continue;
        // now and then nothing, or zeros
        const size = random(70);
        const held = run % 10 === 0 ? new Uint8Array(size) : randomBytes(size);
        const answer = Names.resolved(bytes(bytesToHex(held)));
        const asked: Array<unknown> = [];
        const client = createPublicClient({
          transport: custom({
            request: async ({ params }: { params: [{ data: Hex.Hex }] }) => {
              asked.push(params[0].data);
              return answer;
            },
          }),
        });
        const theirs = yield* Effect.promise(() =>
          client.getEnsAddress({ name, coinType, universalResolverAddress: Names.UNIVERSAL }),
        );
        const { result, requests } = yield* lookup(Ens.address(name, { coinType }), () => answer);
        assert.deepStrictEqual(result, Result.succeed(Option.fromNullishOr(theirs)), answer);
        assert.deepStrictEqual(
          requests.map(({ data }) => data),
          asked,
        );
      }
    }),
  );

  it.effect("the name is normalised first, and the bytes are in lowercase", () =>
    Effect.gen(function* () {
      const answer = Names.resolved(bytes(SCRIPT)).toUpperCase().replace("0X", "0x") as Hex.Hex;
      const { result, requests } = yield* lookup(bitcoin("A.ETH"), () => answer);
      assert.deepStrictEqual(result, Result.succeed(Option.some(SCRIPT)));
      assert.isTrue(requests[0]!.data.includes(recordOf(0n).slice(2)));
    }),
  );

  it.effect("nothing kept, and zeros alone, are none", () =>
    Effect.gen(function* () {
      const none = ["0x", bytes("0x"), bytes("0x00"), bytes(`0x${"00".repeat(32)}`)] as const;
      for (const answer of none) {
        const { result } = yield* lookup(bitcoin("a.eth"), () => Names.resolved(answer));
        assert.deepStrictEqual(result, Result.succeed(Option.none()), answer);
      }
      const { result } = yield* lookup(bitcoin("a.eth"), () =>
        Names.reverting({
          abi: Names.universal,
          errorName: "UnsupportedResolverProfile",
          args: ["0xf1cb7e06"],
        }),
      );
      assert.deepStrictEqual(result, Result.succeed(Option.none()));
    }),
  );

  it.effect(
    "an answer that is no `bytes` is a failure: an Ethereum address, a length too long",
    () =>
      Effect.gen(function* () {
        // a resolver that answers its Ethereum address to every coin type sends no bitcoin there
        const word = (value: bigint) => value.toString(16).padStart(64, "0");
        const wrong = [VITALIK, address(VITALIK), `0x${word(32n)}${word(2n ** 40n)}`] as const;
        for (const answer of wrong) {
          const error = yield* failed(bitcoin("a.eth"), Names.resolved(answer));
          assert.strictEqual((error as Ens.Error).reason._tag, "Resolver", answer);
        }
      }),
  );

  it.effect("of an EVM chain is refused with the id to ask for, and nothing is read", () =>
    Effect.gen(function* () {
      for (const chainId of [0, 1, 10, 8453, 2 ** 31 - 1]) {
        const coinType = toCoinType(chainId);
        assert.deepStrictEqual(yield* refused(Ens.address("a.eth", { coinType })), {
          reason: "Resolver",
          message: `${coinType} is the coin type of an EVM chain: ask for it with { chainId: ${chainId} }`,
        });
      }
    }),
  );

  it.effect("that is none is refused, and nothing is read", () =>
    Effect.gen(function* () {
      for (const coinType of [-1n, -(2n ** 31n), 2n ** 32n, 2n ** 256n]) {
        assert.deepStrictEqual(yield* refused(Ens.address("a.eth", { coinType })), {
          reason: "Resolver",
          message: `${coinType} is not a coin type: one is a whole number from 0 to 2147483647`,
        });
      }
    }),
  );

  it.effect("is not asked of a name written with an Ethereum address, nor of what is no name", () =>
    Effect.gen(function* () {
      for (const name of [`${VITALIK}.eth`, `${VITALIK.slice(2)}.eth`]) {
        assert.deepStrictEqual(yield* refused(bitcoin(name)), {
          reason: "InvalidName",
          message: `${name} is an address with .eth after it. It is one of Ethereum, and none of coin type 0`,
        });
      }
      for (const name of [VITALIK, `0x${"ab".repeat(32)}`, "a..eth", "a b.eth"]) {
        assert.strictEqual((yield* refused(bitcoin(name))).reason, "InvalidName", name);
      }
    }),
  );
});

describe("what cannot be asked, and what misbehaves", () => {
  it.effect("a name that does not normalise is refused with the reason, and nothing is read", () =>
    Effect.gen(function* () {
      for (const effect of [
        Ens.address("a_b.eth"),
        Ens.text("a_b.eth", "url"),
        Ens.avatar("a_b.eth"),
      ]) {
        const { result, requests } = yield* lookup(effect, () => Effect.die("nothing is read"));
        const error = (result as { failure: Ens.Error }).failure;
        assert.strictEqual(error._tag, "EnsError");
        assert.strictEqual(error.reason._tag, "InvalidName");
        assert.strictEqual(
          error.message,
          'Not a valid name: Invalid label "a_b"\u200e: underscore allowed only at start',
        );
        assert.deepStrictEqual(requests, []);
      }
    }),
  );

  it.effect("64 hex digits are refused as a private key, not quoted, and nothing is read", () =>
    Effect.gen(function* () {
      const key = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
      // the letters of full width are normalised to those of a key
      const wide = String.fromCodePoint(0xff41, 0xff43) + key.slice(2);
      for (const typed of [key, `0x${key}`, `0X${key.toUpperCase()}`, wide]) {
        for (const effect of [
          Ens.address(typed),
          Ens.address(typed, { chainId: 8453 }),
          Ens.text(typed, "url"),
          Ens.avatar(typed),
          Ens.resolver(typed),
          Ens.records(typed),
          Ens.normalize(typed),
          Ens.namehash(typed),
        ]) {
          const { result, requests } = yield* lookup<unknown, unknown>(effect, () =>
            Names.resolved(address(VITALIK)),
          );
          assert.deepStrictEqual(requests, []);
          assert.strictEqual(result._tag, "Failure");
          const error = (result as { failure: Ens.Error }).failure;
          assert.strictEqual(error.reason._tag, "InvalidName");
          assert.strictEqual(
            error.message,
            "Not a valid name: 64 hex digits, which may be a private key. Nothing was sent",
          );
        }
      }
    }),
  );

  it.effect("what looks like an address is refused as one, and nothing is read", () =>
    Effect.gen(function* () {
      const wide = String.fromCodePoint(0xff10, 0xff58);
      const mistyped = [
        "0x1234",
        // a letter of the wrong case, a copy cut short by the page it is on, a space at the end
        "0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
        "0xd8dA…6045",
        `${VITALIK} `,
        VITALIK.slice(2),
        // `0x` in full width letters is normalised to that of an address
        `${wide}1234`,
        // a private key with a digit too many: the message does not quote it
        `${"ac09".repeat(16)}a`,
      ].map((typed) => [typed, Result.getOrThrow(Result.flip(Address.makeResult(typed))).message]);
      const said = [...mistyped, [VITALIK, `${VITALIK} is an address, not a name`]] as const;
      for (const [typed, message] of said as ReadonlyArray<readonly [string, string]>) {
        for (const effect of [Ens.address(typed), Ens.text(typed, "url"), Ens.records(typed)]) {
          const { result, requests } = yield* lookup<unknown, unknown>(effect, () =>
            Names.resolved(address(VITALIK)),
          );
          assert.deepStrictEqual(requests, []);
          assert.deepStrictEqual(
            result,
            Result.fail(new Ens.Error({ reason: { _tag: "InvalidName" }, message })),
          );
        }
      }
    }),
  );

  it.effect("digits before a dot are a name, whatever they look like, and so is a short word", () =>
    Effect.gen(function* () {
      const digits = "ac09".repeat(16);
      for (const typed of [`${digits}.eth`, `0x${digits}.eth`, `${VITALIK}.eth`, "0x.eth", "dad"]) {
        const { result, requests } = yield* lookup(Ens.address(typed), () =>
          Names.resolved(address(VITALIK)),
        );
        assert.deepStrictEqual(result, Result.succeed(Option.some(VITALIK)));
        assert.lengthOf(requests, 1);
      }
    }),
  );

  it.effect("a key that is no text cannot be asked for: nothing is read", () =>
    Effect.gen(function* () {
      const { result, requests } = yield* lookup(Ens.text("a.eth", 5 as never), () =>
        Effect.die("nothing is read"),
      );
      assert.strictEqual(result._tag, "Failure");
      const error = (result as { failure: Ens.Error }).failure;
      assert.strictEqual(error.reason._tag, "Resolver");
      assert.match(error.message, /^text: Cannot encode string/);
      assert.deepStrictEqual(requests, []);
    }),
  );

  it.effect("a revert the Universal Resolver does not declare is a failure, with its message", () =>
    Effect.gen(function* () {
      const reverts = {
        "The Universal Resolver reverted: out of names": Names.reverting({
          abi: Names.universal,
          errorName: "Error",
          args: ["out of names"],
        }),
        "The Universal Resolver: resolveWithGateways(…) at … reverted: Panic 0x11: an arithmetic operation overflowed or underflowed":
          Names.reverting({ abi: Names.universal, errorName: "Panic", args: [0x11n] }),
        "The Universal Resolver: resolveWithGateways(…) at … reverted with data no declared error matches: 0xdeadbeef":
          Effect.fail(new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef" })),
      };
      for (const [message, answer] of Object.entries(reverts)) {
        const error = yield* Effect.flip(
          Effect.provide(Ens.address("a.eth"), Names.make({ answer: () => answer }).layer),
        );
        // the call it was, without its arguments and its address
        const said = error.message.replace(/\(0x.*\) at 0x\w+/, "(…) at …");
        assert.deepStrictEqual(
          { tag: error._tag, reason: (error as Ens.Error).reason, message: said },
          { tag: "EnsError", reason: { _tag: "Resolver" }, message },
        );
      }
    }),
  );

  it.effect("an address with no contract at it says so", () =>
    Effect.gen(function* () {
      const error = yield* failed(Ens.address("a.eth"), "0x");
      assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
      assert.strictEqual(
        error.message,
        `resolveWithGateways: it returned no data: there may be no contract at ${Names.UNIVERSAL}, or the one there does not return what the ABI says`,
      );
    }),
  );

  it.effect("a record that is not what was asked for is a resolver that misbehaves", () =>
    Effect.gen(function* () {
      const cases = [
        // an address record that is one byte
        [Ens.address("a.eth"), Names.resolved("0x01")],
        // twenty-one bytes for a chain whose addresses are twenty
        [Ens.address("a.eth", { chainId: 1 }), Names.resolved(bytes(`0x${"11".repeat(21)}`))],
        // a text record that is not ABI text
        [Ens.text("a.eth", "url"), Names.resolved("0x01")],
        // an answer of the Universal Resolver itself that does not decode
        [Ens.text("a.eth", "url"), "0x01"],
      ] as const;
      for (const [effect, answer] of cases) {
        const error = yield* failed(effect, answer);
        assert.strictEqual(error._tag, "EnsError");
        assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
      }
    }),
  );

  it.effect("a failure of the node passes as it is", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The HTTP request to <redacted> failed",
      });
      const names = Names.make({ answer: () => Effect.fail(down) });
      const error = yield* Effect.flip(Effect.provide(Ens.address("a.eth"), names.layer));
      assert.strictEqual(error, down);
    }),
  );
});

// a result of the resolver, written with viem, reads back as the same bytes
describe("the fixtures of these tests", () => {
  it("are what viem encodes", () => {
    assert.strictEqual(
      Names.resolved("0x1234"),
      encodeFunctionResult({
        abi: Names.universal,
        functionName: "resolveWithGateways",
        result: ["0x1234", "0x00000000000000000000000000000000000000f1"],
      }),
    );
  });
});
