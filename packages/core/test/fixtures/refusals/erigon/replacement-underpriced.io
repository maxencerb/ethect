// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from erigon/3.8.2-8a3f3b2c/linux-arm64/go1.27.4 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205390184773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c080a0d984d290f59580e0801426781ad4592688858ca1469a5d17f69ecfdff09773cca00db806e29a91263206812106d40b2fe49a1dd4aaa4ba36afd2005f92244032e4"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"INTERNAL_ERROR: could not replace existing tx"}}
