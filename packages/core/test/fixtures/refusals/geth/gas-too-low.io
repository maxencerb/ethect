// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from Geth/v1.17.10-stable-1df30b18/linux-arm64/go1.27.3 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205398084773594008504a817c800824e209470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a090b29a63e60f383f8f69336f11afbd5471bdc8bba3f4c576e2104e9e890166e1a001282524d7e391a544fca9ed4f357c54385d013895880ba22841f897b477ae7c"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"intrinsic gas too low: gas 20000, minimum needed 21000"}}
