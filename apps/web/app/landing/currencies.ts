export type PayoutCurrency = {
  code: string;
  symbol: string;
  name: string;
  country: string;
  flag: string;
  methods: string;
};

export const currencies: PayoutCurrency[] = [
  {
    code: "ngn",
    symbol: "₦",
    name: "Naira",
    country: "Nigeria",
    flag: "/landing/icons/flags/ng.svg",
    methods: "Bank account",
  },
  {
    code: "kes",
    symbol: "KSh",
    name: "Kenyan shilling",
    country: "Kenya",
    flag: "/landing/icons/flags/ke.svg",
    methods: "Bank or mobile money",
  },
  {
    code: "ugx",
    symbol: "USh",
    name: "Ugandan shilling",
    country: "Uganda",
    flag: "/landing/icons/flags/ug.svg",
    methods: "Mobile money",
  },
  {
    code: "tzs",
    symbol: "TSh",
    name: "Tanzanian shilling",
    country: "Tanzania",
    flag: "/landing/icons/flags/tz.svg",
    methods: "Bank or mobile money",
  },
  {
    code: "rwf",
    symbol: "FRw",
    name: "Rwandan franc",
    country: "Rwanda",
    flag: "/landing/icons/flags/rw.svg",
    methods: "Mobile money",
  },
];

export const currencyPalettes: Record<string, string> = {
  ngn: "bg-[#5b4be0] text-white",
  kes: "bg-[#d2c4ff] text-ink",
  ugx: "bg-[#0d0d12] text-white",
  tzs: "bg-[#1e2cff] text-white",
  rwf: "bg-[#ebe6ff] text-ink",
};

export function formatPayout({ symbol }: PayoutCurrency, amount: number, decimals = 0) {
  const scale = 10 ** decimals;
  const digits = (Math.floor(amount * scale) / scale).toLocaleString("en", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return symbol.length > 1 ? `${symbol} ${digits}` : `${symbol}${digits}`;
}
