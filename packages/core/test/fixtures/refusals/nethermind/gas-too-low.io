// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from Nethermind/v2.2.2+be201120-f/linux-arm64/dotnet10.0.14 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86b638084773594008504a817c800824e209470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a0436a68537a42b273ac105ba318bdf2e8f9000cde8d7bcec84b2be264ccf21e34a03b197ef7b9cb4c8fbe5f2d677e63bf848d533b02af6dceb0b2f536e24742e8f0"]}
<< {"jsonrpc":"2.0","error":{"code":-32000,"message":"transaction invalid, intrinsic gas too low"},"id":1}
