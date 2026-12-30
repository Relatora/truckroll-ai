import type { Metadata } from "next";
import dynamic from "next/dynamic";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import "./globals.css";
import { Suspense } from "react";
import { Providers } from "@/components/providers";
import { DEMO } from "@/lib/demo";

/**
 * The free online demo's bar, checklist and pointers. Spelled out rather than using DEMO, so the
 * bundler can see that a normal build never needs the file.
 */
const Tour = process.env.NEXT_PUBLIC_DEMO === "1" ? dynamic(() => import("@/demo/tour").then((m) => m.Tour)) : null;

/**
 * A link to the demo can say which theme the visitor came from (?theme=dark), so a dark page never
 * opens a bright one. This runs before anything is painted and before next-themes reads the choice,
 * then takes the parameter out of the address.
 */
const ARRIVE_IN_THEME = `try{var u=new URL(location.href),t=u.searchParams.get("theme");if(t){if(t==="light"||t==="dark")localStorage.setItem("theme",t);u.searchParams.delete("theme");history.replaceState(history.state,"",u)}}catch(e){}`;

/**
 * Bricolage Grotesque for display: its optical-size axis draws big headlines with tight,
 * characterful detail that a text face can't. Figtree for the interface: friendly, clear at
 * 13px, with proper tabular figures for times and money.
 */
const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  axes: ["opsz", "wdth"],
});

const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  // Pages set their own name; the browser tab reads "Dispatch board – Truckroll".
  title: { default: "Truckroll", template: "%s – Truckroll" },
  description: "A CRM for heating, cooling and plumbing companies, with AI for dispatch, calls and equipment history.",
  // Invented customers and phone numbers have no business in search results.
  robots: DEMO ? { index: false } : undefined,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // next-themes sets the theme class before React hydrates, which React would otherwise flag.
    <html lang="en" className={`${bricolage.variable} ${figtree.variable} h-full antialiased`} suppressHydrationWarning>
      {DEMO && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: ARRIVE_IN_THEME }} />
        </head>
      )}
      <body className="flex min-h-full flex-col">
        <Providers>
          {/* It reads the current path, which only exists at request time on dynamic routes. */}
          {Tour && (
            <Suspense>
              <Tour />
            </Suspense>
          )}
          {children}
        </Providers>
      </body>
    </html>
  );
}
