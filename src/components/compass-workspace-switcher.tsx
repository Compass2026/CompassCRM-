"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const base = "flex min-h-11 min-w-0 items-center justify-center rounded-xl border px-2 py-2.5 text-center text-sm font-bold leading-tight transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#173B70] focus-visible:ring-offset-2";
const active = "border-[#112847] bg-[#112847] text-white shadow-sm";
const inactive = "border-[#BCD4EE] bg-[#EDF6FF] text-[#112847] hover:border-[#E65C16] hover:bg-[#FFE7D2]";

export function CompassWorkspaceSwitcher({ executiveOrigin }: { executiveOrigin: string }) {
  const pathname = usePathname();
  const inConnect = pathname === "/connect-agency" || pathname.startsWith("/connect-agency/");
  const classes = (selected: boolean) => base + " " + (selected ? active : inactive);

  return (
    <nav aria-label="Compass workspaces" className="mx-auto mt-3 grid w-full max-w-2xl grid-cols-3 gap-2 rounded-2xl border border-[#BCD4EE] bg-white p-2 shadow-sm">
      <a href={executiveOrigin + "/today"} rel="noreferrer" referrerPolicy="no-referrer" className={classes(false)}>Executive OS</a>
      <Link href="/" aria-current={!inConnect ? "page" : undefined} className={classes(!inConnect)}>Compass CRM</Link>
      <Link href="/connect-agency" aria-current={inConnect ? "page" : undefined} className={classes(inConnect)}>Compass Connect</Link>
    </nav>
  );
}
