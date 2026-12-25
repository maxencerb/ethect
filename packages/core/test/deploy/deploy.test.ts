import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { encodeDeployData, getCreate2Address, parseAbi } from "viem";
import {
  Abi,
  Address,
  Call,
  Deploy,
  Err,
  Hash,
  Hex,
  RpcError,
  Transport,
  Tx,
  type _,
} from "../../src/index.ts";
import { inspect } from "node:util";
import { abi, creation } from "../fixtures/contracts/Treasury.ts";
import * as Token from "../fixtures/contracts/Token.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const salt = Hash.keccak256Utf8("treasury v1");
const args = ["Main", alice, 100n, Address.zero] as const;

const CapIsZero = Err.make("CapIsZero");
const deployTreasury = Deploy.fromJson(abi, creation);

const signatures = [
  "constructor(string name, address owner, uint256 cap, address most) payable",
  "error CapIsZero()",
  "error CapTooHigh(uint256 cap, uint256 most)",
  "function cap() view returns (uint256)",
] as const;

/** The message of the failure of an effect. */
const messageOf = <A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) =>
  Effect.map(Effect.flip(effect), ({ message }) => message);

describe("Deploy: a contract to deploy", () => {
  it.effect("is the bytecode, then the arguments, as viem writes them", () =>
    Effect.gen(function* () {
      const expected = encodeDeployData({ abi, bytecode: creation, args });
      const byHand = Deploy.make<[name: _, owner: _, cap: _, most: _]>()(creation, {
        inputs: [Abi.string, Abi.address, Abi.uint256, Abi.address],
        errors: [CapIsZero],
        payable: true,
      });
      for (const deploy of [deployTreasury, Deploy.parse(signatures, creation), byHand]) {
        const deployment = deploy(...args);
        assert.strictEqual(yield* Deploy.initCode(deployment), expected);
        assert.deepStrictEqual(yield* Call.encode(deployment), {
          to: undefined,
          data: expected,
          value: 0n,
        });
        assert.strictEqual(deploy.signature, "constructor(string,address,uint256,address)");
        assert.strictEqual(deploy.mutability, "payable");
        assert.strictEqual(deploy.bytecode, creation);
      }
    }),
  );

  it.effect("a constructor that is not written takes nothing", () =>
    Effect.gen(function* () {
      const bare = [
        Deploy.fromJson([], "0x6001"),
        Deploy.parse(["error Never()"], "0x6001"),
        Deploy.make("0x6001"),
      ];
      for (const deploy of bare) {
        assert.strictEqual(yield* Deploy.initCode(deploy()), "0x6001");
        assert.strictEqual(deploy.signature, "constructor()");
        assert.strictEqual(deploy.mutability, "nonpayable");
      }
    }),
  );

  it.effect("a constructor takes structs, as viem reads them", () =>
    Effect.gen(function* () {
      const written = [
        "struct Fee { address to; uint16 bps; }",
        "constructor(Fee[] fees, bytes data)",
      ] as const;
      const fees = [{ to: alice, bps: 30 }];
      assert.strictEqual(
        yield* Deploy.initCode(Deploy.parse(written, "0x6001")(fees, "0xabcd")),
        encodeDeployData({
          abi: parseAbi(written),
          bytecode: "0x6001",
          args: [fees, "0xabcd"],
        } as never),
      );
    }),
  );

  it("declares every error of its ABI", () => {
    const names = (deployment: Call.Call<any, any>) =>
      Err.of([deployment]).map(({ signature }) => signature);
    const declared = ["AboveCap(uint256,uint256)", "CapIsZero()", "CapTooHigh(uint256,uint256)"];
    assert.deepStrictEqual(names(deployTreasury(...args)), declared);
    assert.deepStrictEqual(names(Deploy.parse(signatures, creation)(...args)), [
      "CapIsZero()",
      "CapTooHigh(uint256,uint256)",
    ]);
    // through the factory, it can also be there already
    assert.deepStrictEqual(names(deployTreasury(...args).pipe(Deploy.deterministic(salt))), [
      ...declared,
      "AlreadyDeployed(address)",
    ]);
  });

  it.effect("an argument that is not of its type fails as that of a function does", () =>
    Effect.gen(function* () {
      const deployment = deployTreasury("Main", alice, -1n, Address.zero);
      const error = yield* Effect.flip(Deploy.initCode(deployment));
      assert.strictEqual(error._tag, "AbiError");
      assert.match(
        error.message,
        /^constructor: Cannot encode uint256, the third of \(string,address,uint256,address\)/,
      );
    }),
  );

  it.effect("a bytecode that is none fails where it is used, and says why", () =>
    Effect.gen(function* () {
      const fail = (bytecode: string) =>
        messageOf(Deploy.initCode(Deploy.fromJson(abi, bytecode)(...args)));
      assert.include(yield* fail("0x"), "an interface or an abstract contract");
      assert.include(yield* fail("6001"), "starts with 0x");
      assert.include(yield* fail("0x600"), "whole bytes");
      assert.include(yield* fail("0x60zz"), "not hex at byte 1");
      const unlinked = `0x6001__$${"3a".repeat(17)}$__6001`;
      assert.include(yield* fail(unlinked), "a library to link at byte 2");
      // what the types refuse
      assert.include(yield* fail(undefined as never), "a string of hex");
      // a file read from a disk, and the object a compiler writes
      assert.include(yield* fail("0x6001\n"), "a line break at one end: trim it");
      assert.include(yield* fail(" 0x6001"), "a line break at one end: trim it");
      assert.include(yield* fail({ object: "0x6001" } as never), "the string is its `object`");
    }),
  );

  it.effect("a constructor that cannot be read fails where it is used, and says why", () =>
    Effect.gen(function* () {
      const fail = (deploy: (...args: ReadonlyArray<any>) => Call.Call<any, any>) =>
        messageOf(Call.encode(deploy(1n)));
      const parse = Deploy.parse as (
        signatures: ReadonlyArray<string>,
        bytecode: string,
      ) => (...args: ReadonlyArray<any>) => Call.Call<any, any>;
      assert.include(yield* fail(parse(["constructor(uint257 a)"], "0x6001")), "uint257");
      assert.include(yield* fail(parse(["constructor(uint256 a) view"], "0x6001")), "Only payable");
      assert.include(yield* fail(parse(["constructor uint256 a"], "0x6001")), "parenthesis");
      const json = Deploy.fromJson as (
        abi: ReadonlyArray<unknown>,
        bytecode: string,
      ) => (...args: ReadonlyArray<any>) => Call.Call<any, any>;
      const item = { type: "constructor", inputs: "none" };
      assert.include(yield* fail(json([item], "0x6001")), "are a list");
      const typed = { type: "constructor", inputs: [{ type: "uint257" }] };
      assert.include(yield* fail(json([typed], "0x6001")), "uint257");
      // a constructor writes the contract: it only reads in no contract there is
      for (const stateMutability of ["view", "pure"]) {
        const reading = { type: "constructor", inputs: [], stateMutability };
        assert.include(
          yield* fail(json([reading], "0x6001")),
          `A constructor is nonpayable or payable, not ${stateMutability}`,
        );
      }
    }),
  );

  it.effect("a constructor of before Solidity 0.7 says public, which changes nothing", () =>
    Effect.gen(function* () {
      const deploy = Deploy.parse(["constructor(uint256 cap) public payable"], "0x6001");
      assert.strictEqual(deploy.signature, "constructor(uint256)");
      assert.strictEqual(deploy.mutability, "payable");
      assert.strictEqual(
        yield* Deploy.initCode(deploy(1n)),
        Hex.concat(["0x6001", Hex.padStart("0x01", 32)]),
      );
    }),
  );

  it("is printed as its constructor and its arguments, without the bytecode", () => {
    const deployment = deployTreasury(...args).pipe(Tx.value(5n));
    assert.deepStrictEqual(JSON.parse(JSON.stringify({ ...toJson(deployment) })), {
      function: "constructor",
      args: ["Main", alice, "100", Address.zero],
      value: "5",
    });
    assert.notInclude(inspect(deployment), creation.slice(2, 40));
    assert.notInclude(
      `${inspect(deployment.pipe(Deploy.deterministic(salt)))}`,
      creation.slice(2, 40),
    );
  });

  it("has a key that tells two contracts apart, though their constructors are written the same", () => {
    const one = Deploy.make("0x6001", { inputs: [Abi.uint256] });
    const two = Deploy.make("0x6002", { inputs: [Abi.uint256] });
    assert.strictEqual(Call.key(one(1n)), Call.key(one(1n)));
    assert.notStrictEqual(Call.key(one(1n)), Call.key(one(2n)));
    assert.notStrictEqual(Call.key(one(1n)), Call.key(two(1n)));
    const through = (deployment: ReturnType<typeof one>, salt: Hex.Hex) =>
      Call.key(deployment.pipe(Deploy.deterministic(salt)));
    assert.notStrictEqual(through(one(1n), salt), through(two(1n), salt));
    assert.notStrictEqual(through(one(1n), salt), through(one(1n), Hex.padStart("0x01", 32)));
    assert.notStrictEqual(through(one(1n), salt), Call.key(one(1n)));
  });
});

/** What a call prints as JSON, its big integers as text. */
const toJson = (call: object): object =>
  JSON.parse(
    JSON.stringify(call, (_, value: unknown) =>
      typeof value === "bigint" ? String(value) : value,
    ),
  ) as object;

describe("Deploy.deterministic", () => {
  const deployment = deployTreasury(...args).pipe(Deploy.deterministic(salt));

  it.effect("is a call to the factory: the salt, then the init code", () =>
    Effect.gen(function* () {
      const init = yield* Deploy.initCode(deployTreasury(...args));
      assert.deepStrictEqual(yield* Call.encode(deployment), {
        to: Deploy.factory,
        data: Hex.concat([salt, init]),
        value: 0n,
      });
      assert.strictEqual(deployment.data.salt, salt);
    }),
  );

  it.effect("is at the address viem computes, whatever is sent with it", () =>
    Effect.gen(function* () {
      const expected = getCreate2Address({
        from: Deploy.factory,
        salt,
        bytecode: yield* Deploy.initCode(deployTreasury(...args)),
      }).toLowerCase();
      assert.strictEqual<string>(yield* Deploy.address(deployment), expected);
      // ether goes with it, said before or after
      const before = deployTreasury(...args).pipe(Tx.value(3n), Deploy.deterministic(salt));
      const after = deployment.pipe(Tx.value(3n));
      for (const paid of [before, after]) {
        assert.strictEqual<string>(yield* Deploy.address(paid), expected);
        assert.strictEqual((yield* Call.encode(paid)).value, 3n);
        assert.strictEqual(paid.data.salt, salt);
      }
    }),
  );

  it.effect("a salt that is not 32 bytes fails, and is quoted", () =>
    Effect.gen(function* () {
      for (const wrong of ["0x01", "0x", `0x${"00".repeat(33)}`, "vault v1" as Hex.Hex]) {
        const failing = deployTreasury(...args).pipe(Deploy.deterministic(wrong as Hex.Hex));
        const message = yield* messageOf(Deploy.address(failing));
        assert.include(message, "A salt is 32 bytes");
        assert.include(message, wrong);
      }
    }),
  );

  it.effect("a salt in capitals is the same salt", () =>
    Effect.gen(function* () {
      const capitals = `0x${salt.slice(2).toUpperCase()}` as Hex.Hex;
      assert.notStrictEqual(capitals, salt);
      const same = deployTreasury(...args).pipe(Deploy.deterministic(capitals));
      assert.strictEqual(yield* Deploy.address(same), yield* Deploy.address(deployment));
    }),
  );

  it.effect("a bytecode that is none fails there too, and nothing throws", () =>
    Effect.gen(function* () {
      const failing = (bytecode: unknown) =>
        Deploy.fromJson(Token.abi, bytecode as string)().pipe(Deploy.deterministic(salt));
      assert.include(yield* messageOf(Deploy.address(failing("0x"))), "The bytecode is empty");
      // nothing, and Foundry's `artifact.bytecode` in place of its `object`: the types refuse both
      for (const none of [undefined, { object: "0x6001" }]) {
        const deployment = failing(none);
        assert.include(yield* messageOf(Deploy.address(deployment)), "a string of hex");
        assert.isString(Call.key(deployment));
        assert.isString(inspect(deployment));
      }
    }),
  );

  it.effect("simulated, it gives the 20 bytes of the address, and refuses any other answer", () =>
    Effect.gen(function* () {
      const answered = (data: string) =>
        Tx.simulate(deployment, { from: alice }).pipe(node({ eth_call: Effect.succeed(data) }));
      // in lower case, however the node writes it
      const { results } = yield* answered(`0x${"AB".repeat(20)}`);
      assert.deepStrictEqual<unknown>(results, [`0x${"ab".repeat(20)}`]);
      // nothing there, and a contract at that address which is not the factory
      for (const other of ["0x", `0x${"00".repeat(12)}${"ab".repeat(20)}`]) {
        assert.include(yield* messageOf(answered(other)), "gave no address");
      }
    }),
  );
});

describe("Deploy.AlreadyDeployed", () => {
  const at = `0x${"de".repeat(20)}` as Address.Address;
  const error = new Deploy.AlreadyDeployed({ at });

  it("says where the contract is, and what makes another one", () => {
    assert.strictEqual(error._tag, "AlreadyDeployed");
    assert.include(error.message, at);
    assert.include(error.message, "change the salt");
    assert.include(
      new Tx.Reverted({ call: 0, reason: error, receipts: [] }).message,
      error.message,
    );
  });

  it.effect("crosses the wire as any custom error", () =>
    Effect.gen(function* () {
      const schema = Tx.Reverted.schema([Err.schema(Deploy.AlreadyDeployed)]);
      const reverted = new Tx.Reverted({ reason: error, receipts: [] });
      const json = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(reverted);
      const back = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(schema))(json);
      assert.instanceOf(back.reason, Deploy.AlreadyDeployed);
      assert.deepStrictEqual(back.reason, error);
    }),
  );
});

/** A node that answers what is given, and dies of anything else. */
const node = (answers: Readonly<Record<string, Effect.Effect<unknown, RpcError.RpcError>>>) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({
      request: (method) => answers[method] ?? Effect.die(new Error(`Asked ${method}`)),
    }),
  );

describe("Deploy: why the factory reverted", () => {
  const deployment = deployTreasury(...args).pipe(Deploy.deterministic(salt));
  const reverted = Effect.fail(RpcError.fromWire({ code: 3, message: "execution reverted" }));

  it.effect("a node that cannot say leaves the reason unknown", () =>
    Effect.gen(function* () {
      const down = Effect.fail(RpcError.fromWire({ code: -32000, message: "no state" }));
      const error = yield* Tx.simulate(deployment, { from: alice }).pipe(
        node({ eth_call: reverted, eth_getCode: down }),
        Effect.flip,
      );
      assert.strictEqual(error._tag === "TxReverted" && error.reason._tag, "RevertUnknown");
    }),
  );

  it.effect("a revert with no data of another contract asks nothing more", () =>
    Effect.gen(function* () {
      // the list declares AlreadyDeployed: it is the call to the token that reverts
      const token = { to: alice, data: `0xabcdef01${"00".repeat(64)}` as Hex.Hex };
      const error = yield* Tx.simulate([token, deployment], {
        from: alice,
        method: "simulateV1",
      }).pipe(
        node({
          eth_simulateV1: Effect.succeed([
            {
              ...block,
              calls: [
                { status: "0x0", returnData: "0x", gasUsed: "0x1", logs: [] },
                { status: "0x1", returnData: `0x${"11".repeat(20)}`, gasUsed: "0x1", logs: [] },
              ],
            },
          ]),
        }),
        Effect.flip,
      );
      assert.strictEqual(error._tag === "TxReverted" && error.reason._tag, "RevertUnknown");
      assert.strictEqual(error._tag === "TxReverted" && error.call, 0);
    }),
  );
});

/** What `eth_simulateV1` says of its block, beside the calls. */
const block = {
  number: "0x1",
  hash: `0x${"00".repeat(32)}`,
  parentHash: `0x${"00".repeat(32)}`,
  timestamp: "0x1",
  gasLimit: "0x1",
  gasUsed: "0x1",
  miner: Address.zero,
  extraData: "0x",
  logsBloom: `0x${"00".repeat(256)}`,
  mixHash: `0x${"00".repeat(32)}`,
  nonce: "0x0000000000000000",
  receiptsRoot: `0x${"00".repeat(32)}`,
  sha3Uncles: `0x${"00".repeat(32)}`,
  size: "0x1",
  stateRoot: `0x${"00".repeat(32)}`,
  transactionsRoot: `0x${"00".repeat(32)}`,
  difficulty: "0x0",
  transactions: [],
  uncles: [],
};
