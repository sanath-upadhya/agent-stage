import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'agent-stage — Social AI Simulation Stage',
  description:
    'Self-hosted multi-agent LLM social-simulation platform with theatrical dark-glass stage controls and budget-guarded routing.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[var(--surface-bg)] text-[var(--text-primary)] antialiased">
        {children}
      </body>
    </html>
  );
}
