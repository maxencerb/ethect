/**
 * Custom errors alone: the modules `Abi` and `Err` by their own paths, and never
 * `@ethect/core`. A class of `Err.make` is no Schema: `Err.schema` gives its Schema.
 */
import * as Abi from "@ethect/core/Abi";
import * as Err from "@ethect/core/Err";
import { Schema } from "effect";

export class Exceeded extends Err.make("Exceeded", { owner: Abi.address, max: Abi.uint256 }) {}
export const Paused = Err.make("Paused", {});
export const Failure = Schema.Union([Err.schema(Exceeded), Err.schema(Paused)]);
export const written = Schema.encodeUnknownSync(Schema.toCodecJson(Failure));
export const orExceeded = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Err.schema(Exceeded)]);
