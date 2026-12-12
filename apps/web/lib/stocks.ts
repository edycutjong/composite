// The 4 core stocks (chosen by the P1a kill test, docs/KILL-TEST-RESULT.md) and the Solana mint the guard trades:
// the xStocks token of each (Token-2022, 8 decimals; scaled-UI multiplier read from the mint account at use).
export interface Stock { id: string; ticker: string; name: string; symbol: string; mint: string; coingecko: string }
export const STOCKS: Stock[] = [
  { id: 'nvidia', ticker: 'NVDAx', symbol: 'NVDA', name: 'NVIDIA', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', coingecko: 'https://www.coingecko.com/en/coins/nvidia-xstock' },
  { id: 'tesla', ticker: 'TSLAx', symbol: 'TSLA', name: 'Tesla', mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', coingecko: 'https://www.coingecko.com/en/coins/tesla-xstock' },
  { id: 'microstrategy', ticker: 'MSTRx', symbol: 'MSTR', name: 'Strategy', mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', coingecko: 'https://www.coingecko.com/en/coins/microstrategy-xstock' },
  { id: 'alphabet-class-a', ticker: 'GOOGLx', symbol: 'GOOGL', name: 'Alphabet', mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', coingecko: 'https://www.coingecko.com/en/coins/alphabet-xstock' },
];
export const stockById = (id: string) => STOCKS.find((s) => s.id === id);
export const SIZES = [50, 500, 5000, 25000] as const;
export const CG_ATTR = 'https://www.coingecko.com/en/api';
