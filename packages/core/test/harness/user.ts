import { Effect } from "effect";

/** A user who says no to the methods given, and yes to the rest. Every prompt is kept. */
export const user = (...refused: ReadonlyArray<string>) => {
  const prompts: Array<string> = [];
  let refusing = refused;
  return {
    prompts,
    /** From now on the user says yes to everything. */
    relent: () => void (refusing = []),
    approve: ({ method }: { readonly method: string }) =>
      Effect.sync(() => {
        prompts.push(method);
        return !refusing.includes(method);
      }),
  };
};
