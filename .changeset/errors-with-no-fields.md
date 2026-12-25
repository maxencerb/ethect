---
"@ethect/core": minor
---

An error or an event with no fields is defined by its name: `class Paused extends Err.make("Paused") {}`, and `Ev.make("Ping")`. `new Paused()` takes nothing. `Err.make("Paused", {})` and `new Paused({})` compile as before.
