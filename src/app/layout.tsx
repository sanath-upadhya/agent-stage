import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'agent-stage',
  description: 'Self-hosted multi-agent LLM social-simulation platform.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
