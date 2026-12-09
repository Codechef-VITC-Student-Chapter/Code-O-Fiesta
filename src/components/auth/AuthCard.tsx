import React from 'react';
import Link from 'next/link';
import HackdayLogo from '@/components/brand/HackdayLogo';
import PixelCluster from '@/components/brand/PixelCluster';

type AuthCardProps = {
  label: string;
  title: string;
  description: React.ReactNode;
  error?: string | null;
  children: React.ReactNode;
  footer?: React.ReactNode;
};

/** Centered card shell shared by the sign-up and team setup pages. */
export default function AuthCard({ label, title, description, error, children, footer }: AuthCardProps) {
  return (
    <div className="relative min-h-screen bg-cream text-ink overflow-x-clip flex flex-col">
      <div className="absolute inset-0 hd-dots opacity-60 pointer-events-none" aria-hidden="true" />

      <header className="relative flex items-center justify-between gap-4 px-5 sm:px-10 pt-6 sm:pt-8">
        <Link href="/" aria-label="Hackday home" className="rounded-md">
          <HackdayLogo size="sm" />
        </Link>
        <span className="hd-label text-charcoal">VITC Student Chapter</span>
      </header>

      <main className="relative flex-1 flex items-center justify-center px-4 sm:px-10 py-12">
        <div className="relative w-full max-w-md hd-rise">
          <PixelCluster
            className="absolute -top-9 -left-1 sm:-left-7"
            variant="scatter"
            color="var(--ink)"
            accent="var(--brand)"
            cell={7}
          />

          <div className="relative hd-card shadow-hd-lg overflow-hidden">
            <div className="px-5 sm:px-8 py-3 border-b-2 border-ink bg-lilac">
              <span className="hd-label text-ink">{label}</span>
            </div>

            <div className="p-5 sm:p-8">
              <h1 className="hd-h2">{title}</h1>
              <div className="mt-2 text-sm text-charcoal">{description}</div>

              {error && (
                <div role="alert" className="hd-alert hd-alert-bad mt-6 text-[#8f1a10]">
                  <span>{error}</span>
                </div>
              )}

              {children}
            </div>
          </div>

          {footer && <div className="mt-6 text-sm text-charcoal text-center">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
