/**
 * Calls alone: the module `Call` by its own path, and never `@ethect/core`. The errors of a
 * read are declared in files of the package it cannot import.
 */
import * as Call from "@ethect/core/Call";
import { Schema } from "effect";

export const Failure = Schema.Union([Call.Error]);
export const orFailure = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Call.Error]);
export const decodeFailure = Schema.decodeUnknownEffect(Call.Error);
