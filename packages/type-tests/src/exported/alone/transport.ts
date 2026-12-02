/**
 * Transports alone: the module `Transport` by its own path, and never `@ethect/core`. The
 * class of a chain it has no node for is declared in a file of the package it cannot import.
 */
import * as Transport from "@ethect/core/Transport";
import { Schema } from "effect";

export const chains = Transport.chains({ 1: Transport.http("https://mainnet.example") });
export const Unknown = Schema.Union([Transport.UnknownChain]);
export const orUnknown = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.UnknownChain]);
