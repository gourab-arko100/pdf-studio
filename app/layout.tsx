import type { Metadata, Viewport } from "next";
import "pdfjs-dist/web/pdf_viewer.css";
import "./studio.css";

const title = "PDF Studio | Edit, organize, and scan PDFs";
const description = "Edit and organize PDFs in your browser, run English and Bengali OCR, and export a separate copy.";

export const metadata: Metadata = {
  title,
  description,
  applicationName: "PDF Studio",
  openGraph: { title, description, type: "website", siteName: "PDF Studio" },
  twitter: { card: "summary", title, description },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f2" },
    { media: "(prefers-color-scheme: dark)", color: "#1b201d" },
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body>{children}</body></html>;
}
