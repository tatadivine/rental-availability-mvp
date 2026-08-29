import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rental Availability Registry",
  description: "Automated rental availability research platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
