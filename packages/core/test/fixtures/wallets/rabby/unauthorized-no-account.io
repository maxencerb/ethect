// a connection while the wallet holds no account: the code of a user who refuses, and no window
// not recorded: written from the source of Rabby 0.94.21: https://github.com/RabbyHub/Rabby/blob/v0.94.21/src/background/controller/provider/index.ts#L96-L101
>> {"method":"eth_requestAccounts","params":[]}
<< {"error":{"code":4001,"message":"wallet must has at least one account"}}
