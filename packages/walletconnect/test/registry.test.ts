import { gzipSync } from "node:zlib";
import { assert, describe, it } from "@effect/vitest";
import * as registry from "../src/apps.ts";
import { link } from "../src/client/link.ts";
import * as Read from "../src/protocol/read.ts";

const { popular, ...constants } = registry;
const apps = Object.values(constants);

describe("the apps of phones that people have", () => {
  it("each have an id of their own: a list keeps the first wallet of an id", () => {
    assert.strictEqual(new Set(apps.map(({ id }) => id)).size, apps.length);
    for (const { id } of apps) assert.match(id, /^[a-z]+(\.[a-z\d]+)+$/);
    assert.strictEqual(new Set(popular).size, popular.length);
    assert.includeMembers(apps, [...popular]);
  });

  it("have links that open an app, and the pages of their stores", () => {
    for (const { get, link: begins, name } of apps) {
      assert.strictEqual(Read.appLink({ native: begins }), begins, name);
      assert.isTrue(URL.canParse(link(begins, "wc:ab@2")), name);
      const { android, ios, site } = get!;
      assert.match(site!, /^https:/, name);
      if (ios !== undefined) assert.match(ios, /^https:\/\/apps\.apple\.com\/app\/id\d+$/, name);
      if (android === undefined) continue;
      assert.match(android, /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[\w.]+$/, name);
    }
  });

  it("have a square picture in them, which asks for nothing", () => {
    for (const { icon, name } of apps) {
      const [head, svg] = [icon!.slice(0, 19), decodeURIComponent(icon!.slice(19))];
      assert.strictEqual(head, "data:image/svg+xml,", name);
      assert.match(
        svg,
        /^<svg xmlns='[^']+' (fill='none' )?viewBox='0 0 (\d+) \2'>.*<\/svg>$/s,
        name,
      );
      assert.notMatch(svg.slice(44), /script|https?:|\bon\w+=/, name);
    }
    // what a page ships for the list that most sites take
    assert.isBelow(gzipSync(JSON.stringify(popular)).length, 6_000);
  });
});
