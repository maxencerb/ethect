import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Emitter from "../../src/internal/emitter.ts";

describe("the events of a provider", () => {
  it("a listener that throws stops nobody, and the page sees what it threw", () => {
    const later: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => later.push(task));
    try {
      const { emit, on } = Emitter.make();
      const heard: Array<unknown> = [];
      const broken = [new Error("first"), new Error("second")];
      on("chainChanged", () => {
        throw broken[0];
      });
      on("chainChanged", (payload) => heard.push(payload));
      on("chainChanged", () => {
        throw broken[1];
      });
      on("chainChanged", (payload) => heard.push(payload));
      // the wallet that tells them is not stopped either
      emit("chainChanged", "0xa");
      assert.deepStrictEqual(heard, ["0xa", "0xa"]);
      assert.deepStrictEqual(
        later.map((task) => {
          try {
            return task();
          } catch (error) {
            return error;
          }
        }),
        broken,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a listener may remove itself, or add another, while it is told", () => {
    const { emit, listenerCount, on, removeListener } = Emitter.make();
    const heard: Array<string> = [];
    const once = () => {
      heard.push("once");
      removeListener("connect", once);
      on("connect", () => heard.push("added"));
    };
    on("connect", once);
    on("connect", () => heard.push("always"));
    emit("connect", {});
    assert.deepStrictEqual(heard, ["once", "always"]);
    assert.strictEqual(listenerCount("connect"), 2);
    emit("connect", {});
    assert.deepStrictEqual(heard, ["once", "always", "always", "added"]);
  });
});
