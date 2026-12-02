import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { ThemeProvider, themeInitScript } from '@/components/theme-provider'
import './globals.css'

export const metadata: Metadata = {
  title: 'UrbanFlow: Bengaluru traffic operations',
  description: 'Traffic monitoring, incident response and route planning for Bengaluru.',
  // app/icon.svg is picked up automatically by the App Router, so no explicit
  // icon paths are needed (and no deleted files are referenced).
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: 'white' },
    { media: '(prefers-color-scheme: dark)', color: 'black' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="antialiased">
        <ThemeProvider>{children}</ThemeProvider>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
