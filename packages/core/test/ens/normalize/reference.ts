import { ens_normalize } from "@adraffy/ens-normalize";
import { Result } from "effect";
import { normalize } from "../../../src/ens/normalize/normalize.ts";

/** A normal form or a reason, as one text: two answers are the same when their texts are. */
const said = (answer: Result.Result<string, string>): string =>
  Result.match(answer, { onSuccess: (name) => `= ${name}`, onFailure: (reason) => `! ${reason}` });

/** What the reference implementation says of a name: its normal form, or the reason it throws with. */
export const reference = (name: string): Result.Result<string, string> =>
  Result.try({ try: () => ens_normalize(name), catch: (thrown) => (thrown as Error).message });

/** Whether a name normalises here as the reference normalises it: the same form, or the same reason. */
export const agrees = (name: string): boolean => said(normalize(name)) === said(reference(name));
