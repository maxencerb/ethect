import { request } from "node:http";
import { type AddressInfo, connect, createServer } from "node:net";
import { describe, expect, it } from "vite-plus/test";
import { isHere, refused } from "./offline.ts";

const ways: Record<string, (host: string) => Promise<unknown>> = {
  fetch: (host) => fetch(`https://${host}/`),
  WebSocket: (host) =>
    new Promise((_, reject) => {
      new WebSocket(`wss://${host}/`).addEventListener("error", reject);
    }),
  "node:http": (host) =>
    new Promise((resolve, reject) => {
      request(`http://${host}/`, resolve).on("error", reject).end();
    }),
  "node:net": (host) =>
    new Promise((resolve, reject) => {
      connect(80, host, () => resolve(undefined)).on("error", reject);
    }),
};

describe("a test that asks another machine", () => {
  // 192.0.2.1 is an address of the documentation: nobody has it
  it.each(Object.keys(ways))("is told which, and gets no answer: %s", async (way) => {
    for (const host of ["node.invalid", "192.0.2.1"]) {
      await expect(ways[way]!(host)).rejects.toBeDefined();
      expect(refused.splice(0).map(({ message }) => message)).toEqual([
        `A test asked ${host}, which is not this machine`,
      ]);
    }
  });

  it.fails("fails, also when it expects no answer", async () => {
    await fetch("https://node.invalid/").catch(() => undefined);
  });
});

describe("a test that asks this machine", () => {
  it("gets its answer, by each name", async () => {
    const server = createServer((socket) => socket.end("HTTP/1.1 204 No Content\r\n\r\n"));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      expect((await fetch(`http://${host}:${port}/`)).status).toBe(204);
    }
    server.close();
  });

  it.each(["localhost.example", "127.0.0.1.example", "10.0.0.1", "1.1.1.1", "::2"])(
    "is not one that asks %s",
    (host) => expect(isHere(host)).toBe(false),
  );
});
