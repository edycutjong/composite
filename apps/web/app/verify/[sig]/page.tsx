import type { Metadata } from 'next';
import { VerifyForm, VerifyResult } from '@/components/Verify';

export const metadata: Metadata = { title: 'Verify a receipt — Composite' };
export default async function Page({ params }: { params: Promise<{ sig: string }> }) {
  const { sig } = await params;
  return (
    <main>
      <div className="eyebrow">Verify</div>
      <VerifyForm initial={sig} />
      <VerifyResult sig={sig} />
    </main>
  );
}
