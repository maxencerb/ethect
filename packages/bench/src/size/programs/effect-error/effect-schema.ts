// Effect alone, failing with one `Schema.TaggedError` class: the least a program pays for
// Schema. The errors of ethect are Schema classes.
import { Effect, Schema } from "effect";

class Failed extends Schema.TaggedError<Failed>()("Failed", { message: Schema.String }) {}

Effect.runPromise(Effect.fail(new Failed({ message: "no" }))).catch(console.log);
