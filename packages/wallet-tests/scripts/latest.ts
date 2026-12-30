/**
 * Says which wallets have a newer version than the one the tests run: a step of the job `drift` of
 * `.github/workflows/night.yml`.
 *
 *   node packages/wallet-tests/scripts/latest.ts
 *
 * It is news, and fails nothing. The lines go to the summary of the run, and to the output `news`,
 * for the issue of a job that failed. `GITHUB_TOKEN`, when set, is sent to the GitHub API alone.
 */
import { appendFileSync } from "node:fs";
import { type Get, news } from "../src/latest.ts";

const get: Get = async (url) => {
  const token = process.env["GITHUB_TOKEN"];
  const ours = token !== undefined && new URL(url).host === "api.github.com";
  const ask = async () => {
    const response = await fetch(url, {
      headers: ours ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return response.text();
  };
  // A server that is away for a moment is asked again.
  return ask().catch(ask);
};

const lines = await news(get);
const said =
  lines.length === 0 ? "The tests run the latest version of every wallet." : lines.join("\n");
const summary = `## The wallets the tests run\n\n${said}\n\n`;
console.log(summary);

const { GITHUB_STEP_SUMMARY, GITHUB_OUTPUT } = process.env;
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary);
if (GITHUB_OUTPUT)
  appendFileSync(GITHUB_OUTPUT, `news<<END_OF_NEWS\n${lines.join("\n")}\nEND_OF_NEWS\n`);
