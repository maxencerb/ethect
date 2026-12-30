import { readdirSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { RpcError } from "../../src/index.ts";
import * as Refusals from "../../src/events/refusals.ts";

const root = new URL("./refusals/", import.meta.url);

/** What a file holds, by its name: `blocks-<limit>` is a refusal for the number of blocks. */
const expected = (file: string): Refusals.TooManyBlocks | undefined => {
  const blocks = /^blocks(?:-(\d+))?\.io$/.exec(file);
  if (blocks === null) return undefined;
  return { limit: blocks[1] === undefined ? undefined : BigInt(blocks[1]) };
};

/**
 * What each node answered `eth_getLogs` with: one folder per client and per
 * gateway of the table, one file per answer, and `others` for the nodes whose
 * words are not in the table. The second line of a file says where it comes
 * from: recorded from a node, or written from the client's source.
 */
const answers = readdirSync(root).flatMap((client) =>
  readdirSync(new URL(`${client}/`, root)).map((file) => {
    const lines = readFileSync(new URL(`${client}/${file}`, root), "utf8").split("\n");
    const response = JSON.parse(lines.find((line) => line.startsWith("<< "))!.slice(3));
    return {
      name: `${client}/${file}`,
      client,
      refusal: expected(file),
      source: lines[1]!,
      wire: response.error,
      error: RpcError.fromWire(response.error),
    };
  }),
);

const refused = (message: string, data?: unknown) =>
  Refusals.of(RpcError.fromWire({ code: -32000, message, data }));

describe("what a node means by refusing a range of blocks", () => {
  it.each(answers)("$name", ({ error, refusal }) => {
    assert.deepStrictEqual(Refusals.of(error), refusal);
  });

  it("a limit that no chain has as many blocks as is none", () => {
    const words = "query exceeds max block range";
    assert.deepStrictEqual(refused(`${words} ${"9".repeat(18)}`), { limit: 10n ** 18n - 1n });
    assert.deepStrictEqual(refused(`${words} ${"9".repeat(100)}`), { limit: undefined });
  });

  it("every answer says where it comes from", () => {
    for (const { name, source } of answers) {
      assert.match(
        source,
        /^\/\/ (recorded from \S+ on \d{4}-\d{2}-\d{2}|not recorded: (written from the source of |quoted in https:))/,
        name,
      );
    }
  });

  it("every client and every gateway of the table has an answer that holds its words", () => {
    const table = { ...Refusals.clients, ...Refusals.gateways };
    for (const [node, words] of Object.entries(table)) {
      const said = answers
        .filter((answer) => answer.client === node && answer.refusal !== undefined)
        .map(({ error }) => `${error.message} ${String(error.data)}`.toLowerCase());
      assert.isNotEmpty(said, node);
      const pattern = new RegExp(Refusals.patternOf(words));
      assert.isTrue(
        said.some((text) => pattern.test(text)),
        `no answer of ${node} holds "${words}"`,
      );
    }
    // and every folder is a node of the table, or the one of the answers that are not read
    assert.deepStrictEqual(
      [...new Set(answers.map((answer) => answer.client))]
        .filter((folder) => !(folder in table))
        .sort(),
      ["nethermind", "others"],
    );
  });

  it("none is taken for a rate limit, also under the status of one", () => {
    for (const { name, wire, refusal } of answers) {
      if (refusal === undefined) continue;
      assert.notStrictEqual(
        RpcError.fromWire(wire, { status: 429 }).reason._tag,
        "RateLimited",
        name,
      );
    }
  });

  it("reads a limit written with a separator", () => {
    assert.deepStrictEqual(refused("eth_getLogs is limited to a 10,000 range"), { limit: 10_000n });
    assert.deepStrictEqual(refused("exceed maximum block range: 1,000,000"), {
      limit: 1_000_000n,
    });
    // a comma that ends the number is no part of it
    assert.deepStrictEqual(refused("query exceeds max block range 500, try fewer"), {
      limit: 500n,
    });
  });

  it("reads no limit from a number written in another way: a part of it is not the limit", () => {
    for (const limit of ["10 000", "10.000", "1.5k", "1 000 000"]) {
      assert.deepStrictEqual(refused(`exceed maximum block range: ${limit}`), {
        limit: undefined,
      });
      assert.isUndefined(refused(`eth_getLogs is limited to a ${limit} range`));
    }
    // a dot that ends the sentence is no part of it
    assert.deepStrictEqual(refused("block range exceeds limit of 1000. Use a smaller one"), {
      limit: 1000n,
    });
  });

  it("reads the words whatever is around them, and whatever their case", () => {
    assert.deepStrictEqual(refused("Exceed Maximum Block Range 2000"), { limit: 2000n });
    assert.deepStrictEqual(refused("rpc error: query exceeds max block range 500 (tip 9)"), {
      limit: 500n,
    });
  });

  it("reads a limit written in thousands", () => {
    assert.deepStrictEqual(refused("eth_getLogs is limited to 10k blocks"), { limit: 10_000n });
    assert.deepStrictEqual(refused("exceed maximum block range: 2K"), { limit: 2000n });
  });

  it("reads a limit on requests, or on anything else, as no limit on blocks", () => {
    for (const message of [
      "eth_getLogs is limited to 10 requests per second",
      "eth_getLogs is limited to 5 - requests per minute for your plan",
      "eth_getLogs is limited to 0 - 5 requests per second",
    ]) {
      const error = RpcError.fromWire({ code: -32000, message });
      assert.strictEqual(error.reason._tag, "RateLimited", message);
      assert.isUndefined(Refusals.of(error), message);
    }
    assert.isUndefined(refused("eth_getLogs is limited to 1 address"));
    assert.isUndefined(refused("You can make eth_getLogs requests with up to a 4 topic filter"));
    // a rate that names a range is still a rate
    assert.isUndefined(
      refused("block range exceeds limit of 100 blocks at more than 5 requests per second"),
    );
  });

  it("gives no limit when the node says none", () => {
    assert.deepStrictEqual(refused("exceed maximum block range"), { limit: undefined });
    assert.deepStrictEqual(refused("Requested range exceeds maximum RPC range limit"), {
      limit: undefined,
    });
    // the data of an error is a limit only when it is a number
    assert.deepStrictEqual(refused("Requested range exceeds maximum RPC range limit", "0xdead"), {
      limit: undefined,
    });
    assert.deepStrictEqual(refused("Requested range exceeds maximum RPC range limit", 5000), {
      limit: undefined,
    });
  });

  it("takes no other refusal for one", () => {
    assert.isUndefined(refused("limit exceeded"));
    assert.isUndefined(refused("invalid block range params"));
    assert.isUndefined(refused("block range extends beyond current head block"));
    assert.isUndefined(refused("filter not found"));
    // a limit on something else, in words that look like those of a limit on blocks
    assert.isUndefined(refused("response size 12000000 exceeds limit of 10000000"));
    assert.isUndefined(refused("invalid params", "address list too large: maximum 1500"));
  });
});
