// a transfer of more ether than exists: no account can pay for it
// recorded from reth/v2.11.0-b9abbcc/x86_64-unknown-linux-gnu on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f88701822e2d843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c89a010000000000000000000000000000000000000000000000000080c080a0b29ca0f677794b985f363e947dc7521c00b06664bb6a32f8fd2f114e9b646f16a05335817e81c47bddcfdcd1fbdd95af021d58505aa658b6c23fe38dcde437a3b4"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"insufficient funds for gas * price + value: have 0 want 1606938044258990275541962092341162602522202994412792835301376"}}
