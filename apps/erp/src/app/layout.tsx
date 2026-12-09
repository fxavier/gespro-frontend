import type { Metadata } from "next";
import { headers } from "next/headers";
import { Geist_Mono, Inter } from "next/font/google";
import { Providers } from "@/components/providers";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";

import "./globals.css";

/**
 * Tipografia: Inter em tudo, a mesma do site — o ERP e o site são o mesmo
 * produto e lêem-se com o mesmo tipo de letra. Geist Mono para códigos e
 * referências. Os numerais tabulares vêm por CSS (globals.css), não da fonte.
 */
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "GestPro — Sistema de Gestão Empresarial",
  description: "Sistema completo de gestão para empresas moçambicanas",
};

/**
 * Lê o nonce CSP do pedido (gerado pelo `src/proxy.ts`) — e, ao ler os
 * cabeçalhos, torna TODAS as rotas dinâmicas. É de propósito (#739): HTML
 * prerendered no build não pode levar um nonce por pedido, e com a CSP
 * aplicada os scripts inline do Next nessas páginas (`/auth/login`,
 * `/auth/recuperar`, `/contactos`…) eram bloqueados — o ecrã de login não
 * hidratava e ninguém entrava. É o requisito documentado do Next para nonces.
 */
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="pt-MZ" suppressHydrationWarning>
      <body className={`${inter.variable} ${geistMono.variable} antialiased`}>
        <Providers nonce={nonce}>
          {children}
          <Toaster />
          <SonnerToaster />
        </Providers>
      </body>
    </html>
  );
}
