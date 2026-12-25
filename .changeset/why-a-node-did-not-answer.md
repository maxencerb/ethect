---
"@ethect/core": patch
---

**A node that gives no answer says why, in the message of the failure.**

| What happened | The message ends with |
| --- | --- |
| a proxy answers with a page of HTML | `a web page, "Just a moment..."` |
| an HTTP error status | the start of what the server said: `HTTP status 401: invalid api key` |
| the URL redirects, and what answers there is no JSON-RPC | `give the URL it leads to` |
| `https://` to a server that speaks `http://` | `the server does not speak TLS there` |
| a request that a browser blocks | that the console says why, CORS for one |
