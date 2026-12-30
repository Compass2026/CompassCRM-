"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const base = "flex min-h-12 min-w-0 items-center justify-center gap-1 rounded-[14px] border px-2 py-2.5 text-center text-sm font-extrabold leading-tight transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2";
const active = "border-[#102B4E] bg-[#102B4E] text-white shadow-sm";
const inactive = "border-[#C1D5EA] bg-[#E8F2FF] text-[#102B4E] hover:border-[#C64B10] hover:bg-[#FFF0D9]";

export function CompassWorkspaceSwitcher({ executiveOrigin }: { executiveOrigin: string }) {
  const pathname = usePathname();
  const inConnect = pathname === "/connect-agency" || pathname.startsWith("/connect-agency/");
  const classes = (selected: boolean) => base + " " + (selected ? active : inactive);

  return (
    <nav aria-label="Compass workspaces" className="mx-auto mt-3 grid w-full max-w-3xl grid-cols-3 gap-2 rounded-[20px] border border-[#C1D5EA] bg-white p-2 shadow-sm">
      <a href={executiveOrigin + "/today"} rel="noreferrer" referrerPolicy="no-referrer" className={classes(false)}>Executive OS</a>
      <Link href="/" aria-current={!inConnect ? "page" : undefined} className={classes(!inConnect)}>Compass CRM</Link>
      <Link href="/connect-agency" aria-current={inConnect ? "page" : undefined} className={classes(inConnect)}>Compass Connect</Link>
    </nav>
  );
}
