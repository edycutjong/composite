import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { Archivo_Black, IBM_Plex_Mono, Source_Serif_4 } from 'next/font/google';
import { Masthead } from '@/components/Masthead';
import { Providers } from '@/components/Providers';
import './globals.css';

const display = Archivo_Black({ weight: '400', subsets: ['latin'], variable: '--font-display', display: 'swap' });
const body = Source_Serif_4({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
const data = IBM_Plex_Mono({ weight: ['400', '600'], subsets: ['latin'], variable: '--font-data', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://composite.edycu.dev'),
  title: 'Composite — a fair price for tokenized stocks while NYSE sleeps',
  description: 'One fair price per tokenized stock from the non-Solana venues CoinGecko lists, and a Solana swap that refuses to trade through it. Powered by CoinGecko API.',
  openGraph: { title: 'Composite', description: 'A Solana swap that refuses to trade through the fair price — with the reason and the dollar cost.', siteName: 'Composite', type: 'website', url: '/' },
  // og:image / twitter:image / icons come from the app/ file conventions (opengraph-image.png, twitter-image.png, icon.svg, apple-icon.png);
  // Next appends a content hash to their URLs, so a re-rendered card is never served from a platform's stale cache.
  twitter: { card: 'summary_large_image', title: 'Composite', description: 'A Solana swap that refuses to trade through the fair price — with the reason and the dollar cost.' },
};
export const viewport: Viewport = { themeColor: '#F3DFD0', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${data.variable}`}>
      <body>
        <Providers>
          <Masthead />
          {children}
          <footer className="foot">
            <span>Composite · fair-price guard for tokenized stocks on Solana · MIT</span>
            <span><Link href="/pitch">Pitch deck</Link> · <Link href="/judge">Judge’s guide</Link></span>
            <span>Market data: <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko API</a> · routes: Jupiter · settlement: Solana mainnet</span>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
