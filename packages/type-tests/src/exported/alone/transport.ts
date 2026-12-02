/**
 * Transports alone: the module `Transport` by its own path, and never `@ethect/core`. The
 * class of a chain it has no node for, and the errors of a node, are declared in files of the
 * package it cannot import.
 */
import * as Transport from "@ethect/core/Transport";
import { Schema } from "effect";

export const chains = Transport.chains({ 1: Transport.http("https://mainnet.example") });
export const Unknown = Schema.Union([Transport.UnknownChain]);
export const orUnknown = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.UnknownChain]);
export const Failure = Schema.Union([Transport.Error, Transport.UnknownChain]);
export const orFailure = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.Error]);
export const encodeFailure = Schema.encodeUnknownSync(Transport.Error);
