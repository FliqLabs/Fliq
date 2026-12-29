import { dollarMode } from "./dollar-flag";
import { fliqApi } from "./fliq-api";
import { walletApi, type DepositSource, type PaymentRequest, type VaultDeposit } from "./wallet-api";

type ReceiveApi = {
  sources(): Promise<DepositSource[]>;
  reserve(source: DepositSource): Promise<VaultDeposit>;
  deposit(depositId: string): Promise<VaultDeposit>;
  requests(): Promise<PaymentRequest[]>;
  ask(amount: string, note: string): Promise<PaymentRequest>;
  cancel(requestId: string): Promise<PaymentRequest>;
};

const live: ReceiveApi = {
  sources: async () => (await walletApi.depositSources()).sources,
  // The address takes any amount from its minimum up, so the smallest one is what gets quoted.
  reserve: ({ token, chain, minimum }) =>
    fliqApi<VaultDeposit>("deposits", {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ token, chain, amount: minimum, to: "wallet" }),
    }),
  deposit: walletApi.deposit,
  requests: async () => (await walletApi.requests()).items,
  ask: (amount, note) => walletApi.createRequest({ amount, note, cash_out_on_arrival: false }),
  cancel: walletApi.cancelRequest,
};

const demoRequests: PaymentRequest[] = [];
let demoDeposit: VaultDeposit;

const mock: ReceiveApi = {
  sources: async () =>
    (["base", "arbitrum", "polygon"] as const).map((chain) => ({
      token: "usdc",
      chain,
      group: "dollars",
      minimum: "1.00",
      eta_seconds: 35,
      direct: false,
      available: true,
      address: null,
    })),
  reserve: async ({ token, chain, minimum }) => {
    demoDeposit = {
      deposit_id: "dep_demo",
      state: "waiting",
      token,
      chain,
      address: "0xDEMO-do-not-send-money-here",
      memo: null,
      used: false,
      amount: minimum,
      minimum,
      fee: "0.02",
      lands: minimum,
      eta_seconds: 35,
      reserved_until: new Date(Date.now() + 10 * 60_000).toISOString(),
      received: null,
      landed: null,
      refunded: null,
      seconds: null,
      created_at: new Date().toISOString(),
    };
    return demoDeposit;
  },
  deposit: async () => demoDeposit,
  requests: async () => [...demoRequests],
  ask: async (amount, note) => {
    const code = `demo${demoRequests.length + 1}`;
    const request: PaymentRequest = {
      request_id: `req_${code}`,
      code,
      link: `https://fliq.cash/pay/you/${code}`,
      amount,
      note,
      state: "open",
      cash_out_on_arrival: false,
      created_at: new Date().toISOString(),
      paid: null,
    };
    demoRequests.unshift(request);
    return request;
  },
  cancel: async (requestId) => {
    const index = demoRequests.findIndex((request) => request.request_id === requestId);
    demoRequests[index] = { ...demoRequests[index], state: "cancelled" };
    return demoRequests[index];
  },
};

export const receiveApi: ReceiveApi = dollarMode === "mock" ? mock : live;
