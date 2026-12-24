import { Predicate } from "effect";

/** The reason of the failure of a request, for the suites whose failures are of several types. */
export const reasonOf = (error: unknown): unknown =>
  Predicate.hasProperty(error, "reason") ? error.reason : error;
