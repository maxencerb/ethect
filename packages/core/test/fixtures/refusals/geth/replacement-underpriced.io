// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from Geth/v1.17.10-stable-1df30b18/linux-arm64/go1.27.3 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205390184773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c080a0a1daf60e823785fbe117b868136030469b7b6d1a03c56e3623b72fb9bff42669a02f8997d4e9670edbc037addbaf2d18fbc49a9446c862e818251a226f284f7c06"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"replacement transaction underpriced"}}
