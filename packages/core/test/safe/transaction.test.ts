import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { encodeFunctionData, encodePacked, concat, parseAbi, size } from "viem";
import { type Address, Erc20, type Hex, type Tx } from "../../src/index.ts";
import { Safe } from "../../src/safe.ts";
import { multiSend, multiSendCallOnly } from "../../src/safe/deployments.ts";
import { type Account, alice, bob, nobody, Probe } from "./owners.ts";

const safe = `0x${"5a".repeat(20)}` as Address.Address;
const token = `0x${"70".repeat(20)}` as Address.Address;
const zero = `0x${"00".repeat(20)}` as Address.Address;
const abi = parseAbi([
  "function multiSend(bytes transactions)",
  "function transfer(address to, uint256 value)",
  "function removeOwner(address prevOwner, address owner, uint256 threshold)",
]);

/** A transaction as another tool made it: its bytes are written by viem. */
const made = Effect.fnUntraced(function* (
  fields: Partial<Safe.Fields>,
  owners: ReadonlyArray<Account> = [],
) {
  const all: Safe.Fields = {
    to: nobody,
    value: 0n,
    data: "0x",
    operation: "call",
    safeTxGas: 0n,
    baseGas: 0n,
    gasPrice: 0n,
    gasToken: zero,
    refundReceiver: zero,
    nonce: 0,
    ...fields,
  };
  const of = { safe, chainId: 1, fields: all };
  const confirmations = yield* Effect.forEach(owners, ({ address, viem }) =>
    Effect.map(
      Effect.promise(() => viem.signTypedData(Safe.typedData(of) as never) as Promise<Hex.Hex>),
      (signature) => ({ owner: address, signature }),
    ),
  );
  return yield* Safe.fromJson(
    JSON.stringify({
      ...of,
      safeTxHash: yield* Safe.hash(of),
      fields: Object.fromEntries(
        Object.entries(all).map(([key, value]) => [
          key,
          typeof value === "bigint" ? `0x${value.toString(16)}` : value,
        ]),
      ),
      confirmations,
      since: "0x10",
    }),
  );
});

interface Inner {
  readonly operation?: 0 | 1;
  readonly to: Address.Address;
  readonly value?: bigint;
  readonly data?: Hex.Hex;
}

/** The calldata of a batch, as viem writes it. */
const batch = (...calls: ReadonlyArray<Inner>) =>
  encodeFunctionData({
    abi,
    functionName: "multiSend",
    args: [
      concat(
        calls.map(({ operation = 0, to, value = 0n, data = "0x" }) =>
          encodePacked(
            ["uint8", "address", "uint256", "uint256", "bytes"],
            [operation, to, value, BigInt(size(data)), data],
          ),
        ),
      ),
    ],
  });
const transfer = (to: Address.Address, value: bigint) =>
  encodeFunctionData({ abi, functionName: "transfer", args: [to, value] });

const only = multiSendCallOnly["1.4.1"][0]!;
const any = multiSend["1.5.0"][0]!;

describe("the calls of a transaction", () => {
  it.effect("are those of the batch it runs", () =>
    Effect.gen(function* () {
      const data = batch({ to: token, data: transfer(nobody, 5n) }, { to: nobody, value: 7n });
      const every = [...Object.values(multiSendCallOnly), ...Object.values(multiSend)].flat();
      expect(every).toHaveLength(8);
      for (const to of every) {
        const { calls } = yield* made({ to, data, operation: "delegatecall" });
        expect(calls).toEqual([
          { to: token, value: 0n, data: transfer(nobody, 5n), operation: "call" },
          { to: nobody, value: 7n, data: "0x", operation: "call" },
        ]);
      }
      // from 1.5.0, the address zero in a batch is the Safe
      const toZero = batch({ to: zero, value: 1n });
      const fifth = yield* made({ to: any, data: toZero, operation: "delegatecall" });
      expect(fifth.calls).toMatchObject([{ to: safe }]);
      const fourth = yield* made({ to: only, data: toZero, operation: "delegatecall" });
      expect(fourth.calls).toMatchObject([{ to: zero }]);
    }),
  );

  it.effect("say that code is run as the Safe", () =>
    Effect.gen(function* () {
      const inside = batch({ operation: 1, to: nobody, data: "0x1234" }, { to: nobody });
      const { calls } = yield* made({ to: any, data: inside, operation: "delegatecall" });
      expect(calls).toMatchObject([{ operation: "delegatecall" }, { operation: "call" }]);
    }),
  );

  it.effect("are one call when they are not what a contract of Safe would run", () =>
    Effect.gen(function* () {
      const data = batch({ to: nobody, value: 7n });
      const whole: ReadonlyArray<Partial<Safe.Fields>> = [
        // a contract of somebody else, whatever its data looks like
        { to: nobody, data, operation: "delegatecall" },
        // a call: the contract runs them as itself
        { to: only, data, operation: "call" },
        // what this contract refuses to run
        { to: only, data: batch({ operation: 1, to: nobody }), operation: "delegatecall" },
        // bytes that another reader would read otherwise
        { to: only, data: `${data}00`, operation: "delegatecall" },
        { to: only, data: data.slice(0, -64) as Hex.Hex, operation: "delegatecall" },
        {
          to: only,
          data: `${data.slice(0, -2)}01` as Hex.Hex,
          operation: "delegatecall",
        },
        { to: only, data: "0x8d80ff0a", operation: "delegatecall" },
        { to: only, data: "0x", operation: "delegatecall" },
      ];
      for (const fields of whole) {
        const { calls } = yield* made(fields);
        const { to, data = "0x", operation } = fields;
        expect(calls).toEqual([{ to, value: 0n, data, operation }]);
      }
    }),
  );
});

describe("Safe.describe", () => {
  it.effect("names what is called, of the contracts it is given and of the Safe", () =>
    Effect.gen(function* () {
      const remove = encodeFunctionData({
        abi,
        functionName: "removeOwner",
        args: [bob.address, alice.address, 2n],
      });
      const transaction = yield* made({
        to: only,
        operation: "delegatecall",
        data: batch(
          { to: token, data: transfer(nobody, 5n) },
          { to: safe, data: remove },
          { to: nobody, data: transfer(nobody, 5n) },
          { to: nobody, value: 3n },
        ),
      });
      const described = Safe.describe(transaction, [Erc20(token)]);
      expect(described).toEqual([
        { ...transaction.calls[0], name: "transfer", args: [nobody, 5n] },
        { ...transaction.calls[1], name: "removeOwner", args: [bob.address, alice.address, 2n] },
        // the same bytes, at an address the program does not know
        transaction.calls[2],
        transaction.calls[3],
      ]);
      expect(Safe.describe(transaction).map(({ name }) => name)).toEqual([
        undefined,
        "removeOwner",
        undefined,
        undefined,
      ]);
      // its types follow the contracts
      const [first] = described;
      if (first?.name === "transfer") {
        const [to, value]: readonly [Address.Address, bigint] = first.args;
        expect([to, value]).toEqual([nobody, 5n]);
      }
    }),
  );

  it.effect("names nothing that is not exactly what the function writes", () =>
    Effect.gen(function* () {
      const data = transfer(nobody, 5n);
      const dirty = `${data.slice(0, 10)}ff${data.slice(12)}` as Hex.Hex;
      const calls: ReadonlyArray<Partial<Safe.Fields>> = [
        // more bytes after the arguments, a dirty address, too few, a selector alone
        { data: `${data}00` },
        { data: dirty },
        { data: data.slice(0, -64) as Hex.Hex },
        { data: data.slice(0, 10) as Hex.Hex },
        // the code of the token, run as the Safe
        { data, operation: "delegatecall" },
      ];
      for (const fields of calls) {
        const transaction = yield* made({ to: token, ...fields });
        expect(Safe.describe(transaction, [Erc20(token)])).toEqual(transaction.calls);
      }
      expect(Safe.describe(yield* made({ to: token, data }), [Probe(token)])).toHaveLength(1);
    }),
  );
});

describe("Safe.toJson and Safe.fromJson", () => {
  it.effect("pass a transaction and its signatures on", () =>
    Effect.gen(function* () {
      const transaction: Safe.Transaction = {
        ...(yield* made({ to: only, data: batch({ to: nobody }), operation: "delegatecall" }, [
          alice,
          bob,
        ])),
        note: "Rent",
        origin: { name: "Test dapp" },
      };
      expect(yield* Safe.fromJson(Safe.toJson(transaction))).toEqual(transaction);
      const contract = { owner: nobody, signature: "0xc0" as Hex.Hex, contract: true };
      const more = { ...transaction, confirmations: [...transaction.confirmations, contract] };
      expect(yield* Safe.fromJson(Safe.toJson(more))).toEqual(more);
    }),
  );

  it.effect("refuse a text that was changed on its way", () =>
    Effect.gen(function* () {
      const text = Safe.toJson(yield* made({ value: 5n }, [alice]));
      const other = Safe.toJson(yield* made({ value: 5n, nonce: 1 }, [alice]));
      const signatureOf = (from: string) => JSON.parse(from).confirmations[0].signature as string;
      const changed = [
        ["Mismatch", text.replace('"value":"0x5"', '"value":"0x6"')],
        ["Mismatch", text.replace('"chainId":1', '"chainId":10')],
        ["Mismatch", text.replace('"nonce":0', '"nonce":1')],
        ["Signature", text.replace(signatureOf(text), signatureOf(other))],
        ["Unreadable", text.replace('"nonce":0', '"nonce":-1')],
        ["Unreadable", text.slice(0, -1)],
        ["Unreadable", "{}"],
        ["Unreadable", ""],
      ] as const;
      for (const [reason, given] of changed) {
        expect(given).not.toBe(text);
        expect(yield* Effect.flip(Safe.fromJson(given))).toMatchObject({
          _tag: "SafeError",
          reason,
        });
      }
      // what is no transaction is written all the same, and refused when it is read
      const never = { ...(yield* made({})), chainId: 0.5 };
      expect(yield* Effect.flip(Safe.fromJson(Safe.toJson(never)))).toMatchObject({
        reason: "Unreadable",
      });
    }),
  );
});

describe("Safe.pack", () => {
  const key = (owner: Address.Address, v = "1b") => ({
    owner,
    signature: `0x${"11".repeat(64)}${v}` as Hex.Hex,
  });

  it.effect("writes the owners in the order of their addresses", () =>
    Effect.gen(function* () {
      const low = `0x${"01".repeat(20)}` as Address.Address;
      const high = `0x${"f1".repeat(20)}` as Address.Address;
      const contract = { owner: nobody, signature: "0xabcd" as Hex.Hex, contract: true };
      const packed = yield* Safe.pack([key(high, "1f"), contract, key(low)]);
      const word = (value: number) => value.toString(16).padStart(64, "0");
      expect(packed).toBe(
        `0x${"11".repeat(64)}1b${nobody.slice(2).padStart(64, "0")}${word(195)}00${"11".repeat(64)}1f${word(2)}abcd`,
      );
      expect(yield* Safe.pack([])).toBe("0x");
    }),
  );

  it.effect("refuses an owner twice, and what is no signature of a key", () =>
    Effect.gen(function* () {
      const wrong = [
        [key(nobody), key(nobody)],
        [{ owner: nobody, signature: "0xabcd" as Hex.Hex }],
        [key(nobody, "00")],
        [key(nobody, "01")],
      ];
      for (const confirmations of wrong) {
        expect(yield* Effect.flip(Safe.pack(confirmations))).toMatchObject({
          _tag: "SafeError",
          reason: "Signature",
        });
      }
    }),
  );
});

describe("a new Safe", () => {
  it.effect("is refused when no contract would take its setup", () =>
    Effect.gen(function* () {
      const { address } = alice;
      const wrong: ReadonlyArray<Safe.Setup> = [
        { owners: [], threshold: 1 },
        { owners: [address], threshold: 0 },
        { owners: [address], threshold: 2 },
        { owners: [address], threshold: 0.5 },
        { owners: [address, address], threshold: 1 },
        { owners: [address, zero], threshold: 1 },
        { owners: [`0x${"0".repeat(39)}1` as Address.Address], threshold: 1 },
        { owners: [address], threshold: 1, salt: -1n },
        { owners: [address], threshold: 1, salt: 2n ** 256n },
        { owners: [address], threshold: 1, version: "1.3.0" as never },
        { owners: ["0x12" as Address.Address], threshold: 1 },
        { owners: [address], threshold: 1, init: { to: nobody, data: "0xabc" } },
      ];
      for (const setup of wrong) {
        for (const refused of [Safe.predict(setup), Safe.deploy(setup)]) {
          expect(yield* Effect.flip(refused as Effect.Effect<unknown, unknown>)).toMatchObject({
            _tag: "SafeError",
            reason: "Setup",
          });
        }
      }
    }),
  );
});

describe("Safe.submitted", () => {
  const handle = (id: string, kind = "safe"): Tx.Pending => ({
    _tag: "Handle",
    kind,
    id,
    from: safe,
    chainId: 1,
  });
  const hash = `0x${"9f".repeat(32)}`;

  it("reads the handle of a Safe, and none of another", () => {
    expect(Option.getOrThrow(Safe.submitted(handle(`${hash}.42.21500000`)))).toEqual({
      safe,
      chainId: 1,
      safeTxHash: hash,
      nonce: 42,
      since: 21500000n,
    });
    const sent = Safe.submitted(handle(`${hash}.42.1.${alice.address}:${hash}`));
    expect(Option.getOrThrow(sent).execution).toEqual({
      _tag: "Transactions",
      hashes: [hash],
      from: alice.address,
      chainId: 1,
    });
    const batch = Safe.submitted(handle(`${hash}.42.1.${alice.address}:eip5792:a.b:c`));
    expect(Option.getOrThrow(batch).execution).toEqual({
      _tag: "Handle",
      kind: "eip5792",
      id: "a.b:c",
      from: alice.address,
      chainId: 1,
    });
    const none = [
      handle(`${hash}.42.1`, "eip5792"),
      handle(hash),
      handle(`${hash}.42`),
      handle(`${hash}.-1.1`),
      handle(`${hash}.42.1.nobody:${hash}`),
      { _tag: "Transactions", hashes: [hash as Hex.Hex], from: safe, chainId: 1 } as const,
    ];
    for (const pending of none) expect(Option.isNone(Safe.submitted(pending))).toBe(true);
  });
});
