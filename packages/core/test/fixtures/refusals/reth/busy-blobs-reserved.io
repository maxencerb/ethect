// a transaction without blobs, of an account that has one with blobs on its way, as its pool says it first
// recorded from reth/v2.11.0-b9abbcc/aarch64-unknown-linux-gnu on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86c8205390d843b9aca0084b2d05e008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c080a07c66347e6e40955933ba2cca16d7080aa0ade1fe61d85f674dbbc3f3c052339ea07bae978ec9ac6c037cf85237f7d50d67e0464185b1ab4109cd8676977e7c0820"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"address already reserved"}}
