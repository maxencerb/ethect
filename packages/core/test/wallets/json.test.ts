import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { Address, Connection } from "../../src/index.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

const disconnected: Connection.State = { _tag: "Disconnected" };
const left: Connection.State = { _tag: "Disconnected", left: "io.metamask" };
const reconnecting: Connection.Reconnecting = {
  _tag: "Reconnecting",
  wallet: "io.metamask",
  accounts: [alice, bob],
  chainId: 8453,
};
const connected: Connection.Connected = {
  ...reconnecting,
  _tag: "Connected",
  accounts: [alice, bob],
};

describe("Connection.toJson", () => {
  it("stores a connection with its wallet, its accounts and its chain", () => {
    // the accounts in EIP-55, as every address is written
    const [a, b] = [alice, bob].map(Address.checksum);
    assert.strictEqual(
      Connection.toJson(connected),
      `{"v":1,"wallet":"io.metamask","accounts":["${a}","${b}"],"chainId":8453}`,
    );
    // confirmed or not, what is stored is the same
    assert.strictEqual(Connection.toJson(reconnecting), Connection.toJson(connected));
  });

  it("stores the wallet the user left", () => {
    assert.strictEqual(Connection.toJson(left), '{"v":1,"left":"io.metamask"}');
  });

  it("stores the wallet that is being asked, over the state it would take the place of", () => {
    assert.strictEqual(Connection.toJson(disconnected), '{"v":1}');
    const connecting = { _tag: "Connecting", wallet: "walletConnect" } as const;
    assert.strictEqual(Connection.toJson(connecting), '{"v":1,"asked":"walletConnect"}');
    assert.strictEqual(
      Connection.toJson({ ...connecting, left: "io.metamask" }),
      '{"v":1,"left":"io.metamask","asked":"walletConnect"}',
    );
    assert.strictEqual(
      Connection.toJson({ ...connecting, replaces: connected }),
      Connection.toJson(connected).replace(/}$/, ',"asked":"walletConnect"}'),
    );
    // read back, and stored again as it was
    for (const state of [connecting, { ...connecting, replaces: connected }]) {
      const text = Connection.toJson(state);
      assert.strictEqual(Connection.toJson(Connection.fromJson(text)), text);
    }
  });
});

describe("Connection.fromJson", () => {
  it("reads every state back: a connection as reconnecting, anything else as disconnected", () => {
    const back = (state: Connection.State) => Connection.fromJson(Connection.toJson(state));
    assert.deepStrictEqual(back(connected), reconnecting);
    assert.deepStrictEqual(back(reconnecting), reconnecting);
    assert.deepStrictEqual(back(disconnected), disconnected);
    assert.deepStrictEqual(back(left), left);
    const connecting = { _tag: "Connecting", wallet: "walletConnect" } as const;
    const asked = "walletConnect";
    assert.deepStrictEqual(back(connecting), { ...disconnected, asked });
    assert.deepStrictEqual(back({ ...connecting, replaces: connected }), {
      ...reconnecting,
      asked,
    });
    // and what was read is stored as it was
    assert.strictEqual(Connection.toJson(back(connected)), Connection.toJson(connected));
  });

  it("reads what was stored before the accounts were checksummed: they were lowercase", () => {
    const stored = `{"v":1,"wallet":"io.metamask","accounts":["${alice}","${bob}"],"chainId":8453}`;
    assert.deepStrictEqual(Connection.fromJson(stored), reconnecting);
    // stored again, they are in EIP-55
    assert.strictEqual(
      Connection.toJson(Connection.fromJson(stored)),
      Connection.toJson(reconnecting),
    );
  });

  it("reads a connection with no account, which a wallet may have left it with", () => {
    assert.deepStrictEqual(
      Connection.fromJson('{"v":1,"wallet":"io.rabby","accounts":[],"chainId":1}'),
      {
        _tag: "Reconnecting",
        wallet: "io.rabby",
        accounts: [],
        chainId: 1,
      },
    );
  });

  it("reads an address in any case as the lowercase one, and leaves out what it does not know", () => {
    // the case is not read as a checksum: no person typed what a cookie holds
    const checksummed = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const text = `{"v":1,"wallet":"io.rabby","accounts":["${checksummed}"],"chainId":1,"theme":"dark"}`;
    assert.deepStrictEqual(Connection.fromJson(text), {
      _tag: "Reconnecting",
      wallet: "io.rabby",
      accounts: [checksummed.toLowerCase() as Address.Address],
      chainId: 1,
    });
  });

  it("reads garbage as disconnected, and never throws", () => {
    const stored = JSON.parse(Connection.toJson(connected)) as Record<string, unknown>;
    const garbage: ReadonlyArray<string | null | undefined> = [
      undefined,
      null,
      "",
      '{"v":1,"left":1}',
      '{"v":2,"left":"io.metamask"}',
      "Connected",
      "{",
      "null",
      "[]",
      "1",
      '"io.metamask"',
      "{}",
      '{"v":1}',
      // a version this library never wrote
      JSON.stringify({ ...stored, v: 2 }),
      JSON.stringify({ ...stored, v: "1" }),
      // a field that is missing, or is not what it should be
      JSON.stringify({ ...stored, wallet: undefined }),
      JSON.stringify({ ...stored, wallet: 1 }),
      JSON.stringify({ ...stored, accounts: alice }),
      JSON.stringify({ ...stored, accounts: [alice, "0x1234"] }),
      JSON.stringify({ ...stored, accounts: [alice, null] }),
      JSON.stringify({ ...stored, chainId: "1" }),
      JSON.stringify({ ...stored, chainId: 1.5 }),
      JSON.stringify({ ...stored, chainId: -1 }),
      JSON.stringify({ ...stored, chainId: 2 ** 60 }),
      JSON.stringify({ ...stored, chainId: null }),
      // the state itself, which is not what is stored
      JSON.stringify(connected),
      // a cookie value that was not decoded
      encodeURIComponent(Connection.toJson(connected)),
      // what tries to be clever
      '{"v":1,"__proto__":{"wallet":"io.metamask","accounts":[],"chainId":1}}',
      `{"v":1,"wallet":"io.metamask","accounts":{"length":1,"0":"${alice}"},"chainId":1}`,
      `${"[".repeat(10_000)}${"]".repeat(10_000)}`,
      "\u0000",
    ];
    for (const text of garbage) {
      assert.deepStrictEqual(Connection.fromJson(text), disconnected, String(text).slice(0, 60));
    }
    // not text at all, from a caller without types
    for (const value of [1, {}, [], Symbol("cookie"), () => "{}"]) {
      assert.deepStrictEqual(Connection.fromJson(value as never), disconnected);
    }
  });
});

describe("Connection.State, as a Schema", () => {
  const Text = Schema.fromJsonString(Connection.State);
  const write = Schema.encodeSync(Text);
  const read = Schema.decodeUnknownOption(Text);
  const states: ReadonlyArray<Connection.State> = [
    disconnected,
    left,
    { ...disconnected, asked: "walletConnect" },
    reconnecting,
    { ...reconnecting, accounts: [], asked: "walletConnect" },
    connected,
    { ...connected, host: true },
    { _tag: "Connecting", wallet: "walletConnect", left: "io.metamask" },
    { _tag: "Connecting", wallet: "walletConnect", replaces: connected },
    { _tag: "Connecting", wallet: "walletConnect", replaces: { ...reconnecting, host: true } },
  ];

  it("gives back each state as it was", () => {
    for (const state of states) assert.deepStrictEqual(read(write(state)), Option.some(state));
  });

  it("writes the accounts in EIP-55", () => {
    const accounts = connected.accounts.map(Address.checksum);
    assert.strictEqual(
      write(connected),
      JSON.stringify({ _tag: "Connected", wallet: "io.metamask", accounts, chainId: 8453 }),
    );
  });

  it("refuses what is no state: another tag, or a connected wallet with no account", () => {
    for (const no of [
      { _tag: "connected", wallet: "one", accounts: [alice], chainId: 1 },
      { _tag: "Connected", wallet: "one", accounts: [], chainId: 1 },
      { _tag: "Connected", wallet: "one", accounts: ["0x1234"], chainId: 1 },
      { _tag: "Connecting" },
      { v: 1 },
    ]) {
      assert.isTrue(Option.isNone(read(JSON.stringify(no))), JSON.stringify(no));
    }
  });
});
