/**
 * What `check-coverage.ts` holds of the pictures "Under the hood", and of the examples of the landing
 * page: each page with that section has one scene, and each scene has a page. A scene is short enough
 * to be read as it plays, and its caption, its code and its picture change at the same times.
 *
 * It does not know whether a scene is true: what it draws is written by hand.
 */
import { runs } from "../src/components/landing/examples.ts";
import { destinations, type Demo } from "../src/components/motion/demo.ts";
import { traces } from "../src/components/motion/trace.ts";
import { slugOf } from "./pages.ts";

/** The guides whose picture is a scene of their own, in place of a storyboard. */
const ownScenes: Readonly<Record<string, string>> = {
  "guides/caching": "CacheScene",
  "guides/contracts": "Portfolio",
};

export const sceneCount = Object.keys(traces).length + Object.keys(ownScenes).length;

const failures: string[] = [];
const fail = (message: string) => void failures.push(message);

/** Whether the times of some changes go up, within the duration. */
function ordered(changes: ReadonlyArray<readonly [number, ...unknown[]]>, duration: number) {
  return changes.every(([at], i) => at >= 0 && at < duration && (!i || at > changes[i - 1][0]));
}

function checkDemo(name: string, demo: Demo, count: number) {
  const { api, moves } = demo;
  const fields = new Set(moves.map(([, , field]) => field));
  const peers = new Set(moves.flatMap(([action]) => destinations(action)));
  if (!api.trim() || moves.length !== count)
    fail(`${name} needs an API example and one move per step`);
  if (fields.size > 3 || peers.size > 2) fail(`${name} exceeds three values or two destinations`);
  for (const [action, input, field, result] of moves) {
    const values = Array.isArray(input) ? input : [input];
    if (
      !values.length ||
      values.length > (action === "dedupe" ? 4 : 3) ||
      values.some((value) => !value.trim()) ||
      !field.trim() ||
      !result.trim()
    )
      fail(`${name} needs inputs and a labelled result for ${action}`);
    if (destinations(action).length && typeof input !== "string")
      fail(`${name} needs one request per packet`);
    if (action === "both" && result.split(" · ").length !== 2)
      fail(`${name} needs one reply from each chain`);
    if (action === "fork" && values.length !== 3)
      fail(`${name} needs an ancestor, old tip and replacement`);
    if (action === "dedupe" && [...new Set(values)].join(" · ") !== result)
      fail(`${name} must emit each distinct log in input order`);
    if (action === "select" && !values.includes(result))
      fail(`${name} must select one of its inputs`);
  }
}

/** What is wrong with the scenes, one line each, from the source of every page by its file. */
export function brokenScenes(sources: ReadonlyMap<string, string>): ReadonlyArray<string> {
  for (const { id, cues, code, duration } of runs) {
    const lines = code.split("\n");
    if (cues[0]?.[0] !== 0 || !ordered(cues, duration)) {
      fail(`Landing example ${id} needs increasing cue times starting at zero within its duration`);
    }
    for (const [, caption, line] of cues) {
      if (!lines[line - 1]?.trim())
        fail(`Landing example ${id} has no code for “${caption}” on line ${line}`);
    }
  }

  const pendingTraces = new Set([...Object.keys(traces), ...Object.keys(ownScenes)]);
  for (const [rel, source] of sources) {
    const slug = slugOf(rel);
    const sections = source.match(/^#{2,6} Under the hood$/gim) ?? [];
    const players = source.match(/^<(?:CacheScene|Portfolio|Trace) \/>$/gm) ?? [];
    if (sections.length || players.length) {
      const player = ownScenes[slug] ?? "Trace";
      if (
        sections.length !== 1 ||
        players.length !== 1 ||
        players[0] !== `<${player} />` ||
        !pendingTraces.delete(slug)
      ) {
        fail(`${rel} needs one matching execution scene for its Under the hood section`);
      }
      for (const { label, steps, names, summary, exchange, example, demo } of traces[slug]?.paths ??
        []) {
        if (!summary?.trim()) fail(`${rel} needs a description for ${label}`);
        if (!traces[slug].family && !demo) fail(`${rel} needs a worked example for ${label}`);
        if (demo) checkDemo(`${rel} (${label})`, demo, steps.length);
        const duration = steps.length * 3;
        if (example && runs.find((run) => run.id === example)?.duration !== duration) {
          fail(`${rel} needs ${label} to match the duration of the landing example`);
        }
        if (exchange) {
          const { moves, slots } = exchange;
          if (
            moves[0]?.[0] !== 0 ||
            !ordered(moves, duration) ||
            !slots.length ||
            slots.some(([, ...updates]) => !ordered(updates, duration))
          ) {
            fail(
              `${rel} needs ${label} to start at zero and use increasing times within its duration`,
            );
          }
          for (const [, action, , value] of moves) {
            if (
              action === "encode" &&
              !/^[0-9a-f]{8}$/i.test(value.replace(/^0x/, "").replace("…", ""))
            ) {
              fail(`${rel} needs four visible bytes to animate encoding in ${label}`);
            }
          }
        }
        if (names.length !== steps.length || names.some((name) => !name || name.length > 8)) {
          fail(`${rel} needs one short stage name per step for ${label}`);
        }
        if (
          steps.length < 2 ||
          steps.some(([, text, operation]) => !text || !operation || operation.length > 24)
        ) {
          fail(`${rel} needs complete steps and short operation labels for ${label}`);
        }
      }
    }
  }
  for (const slug of pendingTraces) fail(`${slug} has a storyboard but no matching section`);
  return failures;
}
