/**
 * Serves what `vp run build` made. The nodes come from `SETTINGS`, as JSON, or are public ones.
 *
 *   vp run build && vp run start
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { Schema } from "effect";
// @ts-ignore: written by the build
import { makeServer } from "./dist/server/server.js";
import { defaults, Settings } from "./src/settings.ts";

const given = process.env["SETTINGS"];
const settings = given
  ? Schema.decodeUnknownSync(Schema.fromJsonString(Settings))(given)
  : defaults;
const port = Number(process.env["PORT"] ?? 3000);

const client = new URL("dist/client/", import.meta.url);
const template = await readFile(new URL("index.html", client), "utf8");
const pages = makeServer(settings);
const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css" };

createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    if (/^\/assets\/[\w.-]+$/.test(url.pathname)) {
      const file = await readFile(new URL(url.pathname.slice(1), client));
      response.writeHead(200, { "content-type": types[extname(url.pathname)] ?? "text/plain" });
      return response.end(file);
    }
    const answer: Response = await pages.respond(new Request(url), template);
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    return response.end(await answer.text());
  })().catch(() => response.writeHead(500).end("The page could not be made."));
}).listen(port, () => console.log(`http://localhost:${port}/?of=vitalik.eth`));
