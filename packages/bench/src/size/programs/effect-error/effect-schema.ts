// Effect alone, failing with one `Schema.TaggedError` class: the least a program pays for
// Schema. No error of ethect is one: they are `Data` classes, and `Err.schema` gives a Schema.
import { Effect, Schema } from "effect";

class Failed extends Schema.TaggedError<Failed>()("Failed", { message: Schema.String }) {}

Effect.runPromise(Effect.fail(new Failed({ message: "no" }))).catch(console.log);
