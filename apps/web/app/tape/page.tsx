import type { Metadata } from 'next';
import { Tape } from '@/components/Tape';

export const metadata: Metadata = { title: 'The tape — Composite', description: 'Every recorded Solana buy of four tokenized stocks, printed against the fair price of its minute. Powered by CoinGecko API.' };
export default function Page() { return <Tape />; }
