/**
 * Serves what `vp run build` made. The nodes come from `SETTINGS`, as JSON, or are public ones.
 *
 *   vp run build && vp run start
 */
import { readdir, readFile } from "node:fs/promises";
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

/** The page runs its own files alone, whatever a token says its name is, and is in no frame. */
const headers = {
  "content-security-policy":
    "default-src 'self'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
};

/** The files of the build, by their path. A name has a hash in it: a browser keeps the file. */
const assets = new Map(
  (await readdir(new URL("assets/", client))).map((name) => [`/assets/${name}`, name]),
);

const answer = async (path: string): Promise<Response> => {
  const name = assets.get(path);
  if (name === undefined) return pages.respond(path, template);
  return new Response(await readFile(new URL(`assets/${name}`, client)), {
    headers: {
      "content-type": types[extname(name)] ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
};

createServer((request, response) => {
  answer(request.url!)
    .then(async (answered) => {
      response.writeHead(answered.status, { ...headers, ...Object.fromEntries(answered.headers) });
      response.end(await answered.bytes());
    })
    .catch((error) => {
      console.error(error);
      response.writeHead(500).end("The page could not be made.");
    });
}).listen(port, () => console.log(`http://localhost:${port}/?of=vitalik.eth`));
