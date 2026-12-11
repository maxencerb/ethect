// The same with a `Data.TaggedError` class: an error that is no Schema.
import { Data, Effect } from "effect";

class Failed extends Data.TaggedError("Failed")<{ readonly message: string }> {}

Effect.runPromise(Effect.fail(new Failed({ message: "no" }))).catch(console.log);
