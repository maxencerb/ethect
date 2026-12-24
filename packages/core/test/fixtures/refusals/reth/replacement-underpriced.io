// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from reth/v2.11.0-b9abbcc/aarch64-unknown-linux-gnu on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205390184773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a0526751c766a2b095394349398e41e564f1faf5f443d003df5c1fd6a19cfec596a0767bc3316a6c07cd41ab5f8a81f4e5b2ed37e062ebf4951881f8e04770cf6efa"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"replacement transaction underpriced"}}
