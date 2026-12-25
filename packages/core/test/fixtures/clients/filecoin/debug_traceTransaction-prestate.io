// the prestateTracer writes a nonce in hex, where geth writes a JSON number
// recorded from Filecoin on 2026-12-25
>> {"jsonrpc":"2.0","id":1,"method":"debug_traceTransaction","params":["0x2044c81f905fc9a0aef672723e23a5a361f713d0f5a5bad55c16066d23f0a04d",{"tracer":"prestateTracer"}]}
<< {"jsonrpc":"2.0","id":1,"result":{"0xff00000000000000000000000000000000372b37":{"balance":"0x57401e3352f38297a","nonce":"0x57a3"},"0xff00000000000000000000000000000000372b53":{"balance":"0x2bad06dcf4dd8b405a98","nonce":"0x0"}}}
