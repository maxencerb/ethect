import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { Abi, Contract, Erc20, Err, Ev, Fn } from "../../src/index.ts";

// The hash of a signature is most of what the first contract of a program costs to define: it is
// taken when it is asked for, once.

/** The signatures hashed while `run` runs: each is encoded once, as UTF-8, to be hashed. */
const hashedBy = (run: () => unknown): ReadonlyArray<string | undefined> => {
  const encode = vi.spyOn(TextEncoder.prototype, "encode");
  try {
    run();
    return encode.mock.calls.map(([text]) => text);
  } finally {
    encode.mockRestore();
  }
};

describe("the hash of a signature", () => {
  it("is not taken when a contract is defined, extended, ruled or put at an address", () => {
    const hashed = hashedBy(() => {
      const parsed = Abi.parse(["function mint(uint256 id)", "error Paused()", "event Minted()"]);
      const made = Contract.make({
        burn: Fn.nonpayable()("burn", { inputs: [Abi.uint256] }),
        Burnt: Ev.make("Burnt", { id: Abi.uint256 }),
        Empty: Err.make("Empty", {}),
      });
      const token = Contract.extend(Contract.extend(Erc20, parsed), made);
      Contract.rules(token, { symbol: { cache: { timeToLive: 0 } } });
      token("0x0000000000000000000000000000000000000001" as never).mint(1n);
    });
    assert.deepStrictEqual(hashed, []);
  });

  it("is taken once for a function and its copies", () => {
    const burn = Fn.nonpayable()("burn", { inputs: [Abi.uint256] });
    const Token = Contract.make({ burn, Empty: Err.make("Empty", {}) });
    const hashed = hashedBy(() => {
      assert.strictEqual(Token.burn.selector, "0x42966c68");
      assert.strictEqual(Token.burn.selector, burn.selector);
    });
    assert.notStrictEqual(Token.burn, burn as unknown);
    assert.deepStrictEqual(hashed, ["burn(uint256)"]);
  });

  it("is taken once for an event and for an error", () => {
    const Paused = Err.make("Paused", {});
    const Transfer = Ev.make("Transfer", { value: Abi.uint256 });
    const hashed = hashedBy(() => {
      for (let time = 0; time < 2; time++) {
        assert.strictEqual(Paused.selector, "0x9e87fac8");
        assert.strictEqual(Transfer.topic.length, 66);
        assert.instanceOf(Err.decode([Paused], "0x9e87fac8"), Paused);
        assert.deepStrictEqual(Ev.decode(Transfer, []), []);
      }
    });
    assert.deepStrictEqual(hashed, ["Paused()", "Transfer(uint256)"]);
  });
});
