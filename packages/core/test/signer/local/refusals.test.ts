import { readdirSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { RpcError, TransportError } from "../../../src/index.ts";
import * as Refusals from "../../../src/signer/local/refusals.ts";

const root = new URL("../../fixtures/refusals/", import.meta.url);

/** What a file holds, by its name: `nonce-too-low`, `already-known`, `busy`, or another refusal. */
const expected = (file: string): Refusals.Refusal | undefined =>
  file.startsWith("nonce-too-low")
    ? "nonceTooLow"
    : file.startsWith("already-known")
      ? "alreadyKnown"
      : file.startsWith("busy")
        ? "busy"
        : undefined;

/**
 * What each client answered `eth_sendRawTransaction` with: one folder per
 * client, one file per answer. The second line of a file says where it comes
 * from: recorded from a node, or written from the client's source.
 */
const answers = readdirSync(root).flatMap((client) =>
  readdirSync(new URL(`${client}/`, root)).map((file) => {
    const lines = readFileSync(new URL(`${client}/${file}`, root), "utf8").split("\n");
    const response = JSON.parse(lines.find((line) => line.startsWith("<< "))!.slice(3));
    return {
      name: `${client}/${file}`,
      client: client as Refusals.Client,
      refusal: expected(file),
      source: lines[1]!,
      error: RpcError.fromWire(response.error),
    };
  }),
);

describe("what a node means by refusing a transaction", () => {
  it.each(answers)("$name", ({ error, refusal }) => {
    assert.strictEqual(Refusals.of(error), refusal);
  });

  it("every answer says where it comes from", () => {
    for (const { name, source } of answers) {
      assert.match(
        source,
        /^\/\/ (recorded from \S+ on \d{4}-\d{2}-\d{2}|not recorded: written from the source of )/,
        name,
      );
    }
  });

  it("every client of the table has its answers, and every text of the table has one", () => {
    for (const [client, texts] of Object.entries(Refusals.clients)) {
      for (const refusal of ["nonceTooLow", "alreadyKnown", "busy"] as const) {
        const messages = answers
          .filter((answer) => answer.client === client && answer.refusal === refusal)
          .map((answer) => answer.error.message.toLowerCase());
        // anvil has no word for "busy": it queues such a transaction
        if (client !== "anvil" || refusal !== "busy") {
          assert.isNotEmpty(messages, `${client} ${refusal}`);
        }
        for (const text of texts[refusal]) {
          assert.isTrue(
            messages.some((message) => message.includes(text)),
            `no answer of ${client} holds "${text}"`,
          );
        }
      }
    }
    assert.deepStrictEqual(
      [...new Set(answers.map((answer) => answer.client))].sort(),
      Object.keys(Refusals.clients).sort(),
    );
  });

  it("reads the words whatever is around them, and whatever their case", () => {
    const refused = (message: string) => Refusals.of(RpcError.fromWire({ code: -32000, message }));
    assert.strictEqual(refused("Nonce Too Low"), "nonceTooLow");
    assert.strictEqual(refused("rejected: nonce too low (tx 3, state 5)"), "nonceTooLow");
    assert.strictEqual(refused("ALREADY KNOWN"), "alreadyKnown");
    assert.strictEqual(refused("Known transaction"), "alreadyKnown");
    assert.strictEqual(refused("rejected: Authority Already Reserved (0x12)"), "busy");
  });

  it("takes no other refusal for one of them", () => {
    const refused = (message: string) => Refusals.of(RpcError.fromWire({ code: -32000, message }));
    for (const message of [
      "unknown transaction type",
      "nonce too high",
      "transaction underpriced",
      "Transaction nonce is consumed by a pending code delegation of the sender, so it can never be executed",
      "intrinsic gas too low",
      "execution reverted",
      "",
    ]) {
      assert.isUndefined(refused(message), message);
    }
  });

  it("is about the answer of a node only", () => {
    const unreachable = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "nonce too low",
    });
    for (const failure of [
      unreachable,
      new Error("nonce too low"),
      { _tag: "RpcError" },
      { _tag: "RpcError", message: 7 },
      "nonce too low",
      undefined,
      null,
    ]) {
      assert.isUndefined(Refusals.of(failure));
    }
  });
});
