/**
 * What is under a key, as text:
 *
 * ```text
 * {"_tag":"Asked","id":"0x…","calls":"0x…"}         a wallet is asked. Until it answers, nobody knows
 *                                                   whether it was sent. `sent` is what its signer named
 *                                                   before it left: a batch, an operation, that of a Safe
 * {"_tag":"Unsigned","id":"0x…","calls":"0x…"}      a key of the program signs it. Nothing left: what it
 *                                                   signs is written here before that
 * {"_tag":"Sent","calls":"0x…","sent":{…}}          what is waited for, as `Tx.toJson` writes it. With the
 *   "raw":"0x…"                                     bytes, when a key of the program signed them
 *   "mined":["0x…"]                                 the transactions of a handle, once it gave receipts
 *   "id":"0x…"                                      of the run that sent those bytes again, when one did
 * {"_tag":"Reverted","calls":"0x…","sent":{…}}      a transaction of a Safe, which reverted. Its owner
 *                                                   signed it, and anybody can still execute it
 * ```
 *
 * `calls` says which calls these are, as one hash. `id` is of one run: what it wrote is told from what
 * another one wrote of the same calls.
 *
 * Each has a `"version":1` too. What is kept outlives a release: a page that was open before a deploy, a
 * deploy that is taken back and a second server read what another release wrote. None is version 1. One
 * that is not known here is not read, whatever else it says: nobody knows then whether it was sent. A key
 * that is not known is left out, so one that must not be missed takes the next version.
 */
import { Effect, Schema } from "effect";
import * as Call from "../../call/Call.ts";
import type { Calls } from "../../internal/calls.ts";
import { contentOf } from "../../internal/content.ts";
import { textOf } from "../../internal/json.ts";
import { absent } from "../../internal/schema.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { schema as pending } from "../json.ts";

const VERSION = 1;
const version = absent(Schema.Literal(VERSION));

const Kept = Schema.Union([
  Schema.TaggedStruct("Asked", {
    version,
    id: Hash.schema,
    calls: Hash.schema,
    sent: absent(pending),
  }),
  Schema.TaggedStruct("Unsigned", { version, id: Hash.schema, calls: Hash.schema }),
  Schema.TaggedStruct("Sent", {
    version,
    id: absent(Hash.schema),
    calls: Hash.schema,
    sent: pending,
    raw: absent(Hex.schema),
    mined: absent(Schema.Array(Hash.schema)),
  }),
  Schema.TaggedStruct("Reverted", { version, calls: Hash.schema, sent: pending }),
]);

export type Kept = typeof Kept.Type;

const text = textOf(Kept);

export const { fromJson } = text;
export const toJson = (kept: Kept): string => text.toJson({ ...kept, version: VERSION });

/** What calls do, as one hash: the target, the ether and the data of each, in order. */
export const contentsOf = (calls: Calls) =>
  Effect.map(Effect.forEach(calls, Call.encode), (encoded) =>
    Hash.keccak256Utf8(encoded.map(contentOf).join()),
  );
