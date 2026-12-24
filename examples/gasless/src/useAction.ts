import { Effect } from "effect";
import { useState } from "react";
import { type Failure, inWords } from "./errors.ts";
import { run, type Services } from "./ethect.ts";

/** Runs one thing at a time from a click, and says why it failed. */
export function useAction() {
  const [state, setState] = useState<{ readonly busy: boolean; readonly problem?: string }>({
    busy: false,
  });
  const start = (action: Effect.Effect<unknown, Failure, Services>) => {
    if (state.busy) return;
    setState({ busy: true });
    run(
      Effect.match(action, {
        onSuccess: () => setState({ busy: false }),
        onFailure: (error) => setState({ busy: false, problem: inWords(error) }),
      }),
    );
  };
  return { ...state, start };
}
