// The least a program run by Effect ships: the fiber runtime, and nothing else.
import { Effect } from "effect";

void Effect.runPromise(Effect.succeed(1)).then(console.log);
