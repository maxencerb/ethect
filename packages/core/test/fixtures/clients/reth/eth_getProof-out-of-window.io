// a proof asked too far behind the head is refused with the code of pruned history
// recorded from reth/v2.11.0-b9abbcc/x86_64-unknown-linux-gnu on 2026-11-28
>> {"jsonrpc":"2.0","id":1,"method":"eth_getProof","params":["0x0000000000000000000000000000000000000000",[],"0x1945ba0"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":4444,"message":"distance to target block exceeds maximum proof window"}}
