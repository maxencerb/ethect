// a transfer of twice what the account holds
// recorded from Nethermind/v2.2.2+be201120-f/linux-arm64/dotnet10.0.14 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f873638084773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c8881bc16d674ec8000080c080a031e5d2d06ca0fc33d5bc1da5d0a68b8cc746df5284fcff54a6d20dcfbabcfc44a0348b9e7b86b81d0e77b1c3be3df7ef68ede129789bdb0c9c06449642c455c070"]}
<< {"jsonrpc":"2.0","error":{"code":-32000,"message":"insufficient funds for gas * price + value, Balance is 1000000000000000000 less than sending value 2000000000000000000"},"id":1}
