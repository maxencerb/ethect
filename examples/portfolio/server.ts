/**
 * Serves what `vp run build` made. The nodes come from `SETTINGS`, as JSON, or are public ones.
 *
 *   vp run build && vp run start
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { Schema } from "effect";
import { defaults, Settings } from "./src/settings.ts";

const given = process.env["SETTINGS"];
const settings = given
  ? Schema.decodeUnknownSync(Schema.fromJsonString(Settings))(given)
  : defaults;
const port = Number(process.env["PORT"] ?? 3000);

const built = new URL("dist/server/server.js", import.meta.url).href;
const { makeServer } = (await import(built)) as typeof import("./src/server.tsx");
const pages = makeServer(settings);

const client = new URL("dist/client/", import.meta.url);
const template = await readFile(new URL("index.html", client), "utf8");
const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css" };

const answer = async (path: string): Promise<Response> => {
  const [asset] = /^\/assets\/[\w.-]+$/.exec(path) ?? [];
  if (!asset) return pages.respond(path, template);
  const type = types[extname(asset)] ?? "text/plain";
  return new Response(await readFile(new URL(`.${asset}`, client)), {
    headers: { "content-type": type },
  });
};

createServer((request, response) => {
  answer(request.url!)
    .then(async (answered) => {
      response.writeHead(answered.status, Object.fromEntries(answered.headers));
      response.end(await answered.bytes());
    })
    .catch((error) => {
      console.error(error);
      response.writeHead(500).end("The page could not be made.");
    });
}).listen(port, () => console.log(`http://localhost:${port}/?of=vitalik.eth`));
