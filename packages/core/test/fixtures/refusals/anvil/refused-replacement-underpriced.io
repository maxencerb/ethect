// another transaction at the nonce of a pending one, with the same fees
// recorded from anvil/v1.9.0 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69010184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80280c001a02d17f617dc859b66e6cdd7c3eb82f1f2d7237f2652f669a515127cf23f0f30a4a044055f380e4ea382cf0ee020338789149b9d1047a118126b4fc488f01b11b90d"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"replacement transaction underpriced"}}
