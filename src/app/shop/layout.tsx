import type { Metadata } from "next";

// The page is a client component, so its own tab title lives here.
export const metadata: Metadata = { title: "My shop — SnapList" };

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return children;
}
