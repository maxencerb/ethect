// a transaction with blobs, past the next nonce of the account. Its 280 kB of hex are cut short here
// recorded from reth/v2.11.0-b9abbcc/aarch64-unknown-linux-gnu on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x03fa02194bf88b820539…"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"nonce too high"}}
