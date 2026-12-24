// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from reth/v2.11.0-b9abbcc/aarch64-unknown-linux-gnu on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205398084773594008504a817c800824e209470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a0654bf9984f71a789e633b232f8963703b79e0f2a0fe25049235819194e7d968aa07ea76d7c33798c5f9db62301bc6b2cd5b33b3184df0f9c72103eb7505c6e4968"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"intrinsic gas too low"}}
