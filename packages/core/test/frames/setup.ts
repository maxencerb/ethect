import type { TestProject } from "vite-plus/test/node";
import { type Name, start } from "./clients.ts";

/** The clients are started once for every test, and stopped whatever became of them. */
export default async function setup({ provide }: TestProject) {
  const { urls, stop } = await start();
  provide("urls", urls);
  return stop;
}

declare module "vite-plus/test" {
  interface ProvidedContext {
    readonly urls: Record<Name, string>;
  }
}
