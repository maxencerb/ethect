---
"@ethect/core": patch
---

**A WebSocket that does not open says which node, and why where the platform tells.** The message was `The node cannot be reached`. It is now `rpc.example.com cannot be reached: HTTP status 401`, or says that the platform gives no reason, as browsers and Node do not. A server that closes the connection has its code and its words in the message.

The user and the password of a WebSocket URL, `wss://user:password@node.example`, are sent as an `Authorization` header by a constructor that takes headers, such as `NodeSocket.layerWebSocketConstructor`. Node left them out, and the node answered 401. `Socket.layerWebSocketConstructorGlobal` takes no headers, and leaves them out as before.
