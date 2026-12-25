import { assert, it } from "@effect/vitest";
import * as Base64 from "effect/encoding/Base64";
import { base64 } from "../../src/internal/base64.ts";

it.each([
  ["nothing", ""],
  ["one, two and three bytes", "a:ab:abc"],
  ["a user and a password", "me:p@ss/+?"],
  ["letters past ASCII", "zoé:пароль:密码:🔑"],
  ["half of a pair", "a\ud83d"],
  ["more than a call takes arguments", "<svg>é</svg>".repeat(50_000)],
])("gives what Effect's Base64 does: %s", (_, text) => {
  assert.strictEqual(base64(text), Base64.encode(text));
});
