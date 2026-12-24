// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from anvil/v1.9.0 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d827a690184773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c080a0890bf95b9395aaf8c8c92d89d1df40e9b10d6bcabee370aae432e3da07bab3f9a03fa9886ba15d6b3321ea1421679cd17477504589bb1b400bf328d1d08732e7cb"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"replacement transaction underpriced"}}
