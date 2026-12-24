import { assert, describe, it } from "@effect/vitest";
import * as Read from "../../src/protocol/read.ts";

const redirectOf = (redirect: unknown) => Read.metadata({ name: "Wallet", redirect }).redirect;

describe("JSON of a peer", () => {
  it("keeps every digit, in its texts as well", () => {
    const long = String(2n ** 80n);
    const text = `{"a":${long},"b":"${long}","c":[1.5,-12],"d":"\\\\"}`;
    assert.deepStrictEqual(Read.exactJson(text), { a: long, b: long, c: [1.5, -12], d: "\\" });
  });

  it("that is none is read in no time, whatever it is made of", () => {
    // each quote opens a text that nothing closes: read one by one, half a minute
    const text = `"${String.raw`\"`.repeat(200_000)}`;
    const before = performance.now();
    assert.isUndefined(Read.exactJson(text));
    assert.strictEqual(Read.quoted(text), text);
    assert.isBelow(performance.now() - before, 5000);
  });
});

describe("what the other side says of itself", () => {
  it("is taken with whatever is missing left empty", () => {
    const icon = "https://example.com/icon.png";
    assert.deepStrictEqual(Read.metadata({ name: "Wallet", icons: [1, icon] }), {
      name: "Wallet",
      description: "",
      url: "",
      icons: [icon],
    });
    assert.deepStrictEqual(Read.metadata(null), { name: "", description: "", url: "", icons: [] });
  });

  it("keeps the addresses that open its app", () => {
    const redirect = { native: "example-wallet://", universal: "https://wallet.example" };
    assert.deepStrictEqual(redirectOf({ ...redirect, linkMode: true }), redirect);
    assert.deepStrictEqual(redirectOf({ native: "example-wallet:" }), {
      native: "example-wallet:",
    });
  });

  it("drops an address that would run in the page, or that is none", () => {
    for (const address of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "blob:https://example.com/1",
      "file:///etc/hosts",
      "about:blank",
      "view-source:https://example.com",
      "intent://example.com#Intent;scheme=http;end",
      "example-wallet",
      "",
      7,
    ]) {
      assert.isUndefined(redirectOf({ native: address, universal: address }), String(address));
    }
  });

  it("has the address of a site, or none", () => {
    const urlOf = (url: unknown) => Read.metadata({ url }).url;
    assert.strictEqual(urlOf("https://wallet.example/a"), "https://wallet.example/a");
    assert.strictEqual(urlOf("http://localhost:3000"), "http://localhost:3000");
    for (const url of ["javascript:alert(1)", "example-wallet://", "wallet.example", "", 7]) {
      assert.strictEqual(urlOf(url), "", String(url));
    }
  });
});
