// a transaction while the window of Safe{Wallet} shows another one
// not recorded: written from the source of this library: src/safe/app/provider.ts
>> {"method":"wallet_sendCalls","params":[{"version":"2.0.0","chainId":"0x1","from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","atomicRequired":true,"calls":[{"to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1"}]}]}
<< {"error":{"code":-32002,"message":"Safe{Wallet} is already asking for a signature: finish or close it first. If nothing is open there, try again in a minute"}}
