// The fiber runtime alone, imported from its own path.
import * as Effect from "effect/Effect";

void Effect.runPromise(Effect.succeed(1)).then(console.log);
