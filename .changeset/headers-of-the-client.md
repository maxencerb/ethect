---
"@ethect/core": patch
---

A secret header that your own `HttpClient` adds, with `HttpClient.mapRequest` or `FetchHttpClient.RequestInit`, is taken out of the failures of a transport and of a queue of Safe when the server repeats it. These are the headers that Effect hides in a trace: `Authorization`, `Cookie`, `X-Api-Key`, and those you name in `Headers.CurrentRedactedNames`. Each value of a `Cookie` is looked for alone too.
