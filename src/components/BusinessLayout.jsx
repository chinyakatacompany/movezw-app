import React, { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft, Bell, BriefcaseBusiness, ChartNoAxesCombined, CreditCard,
  GitBranch, LayoutDashboard, LogOut, MapPin, Menu, Settings, Truck,
  Users, Wallet, Wrench, X, Building2,
} from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/api/supabaseClient";
import AccountPortalSwitcher from "@/components/AccountPortalSwitcher";

const NAV = [
  { label: "Dashboard", to: "/business", icon: LayoutDashboard, active: (l) => l.pathname === "/business" && !l.hash },
  { label: "My Vehicles", to: "/business#fleet-vehicles", icon: Truck, active: (l) => l.hash === "#fleet-vehicles" },
  { label: "My Drivers", to: "/business/drivers", icon: Users, active: (l) => l.pathname === "/business/drivers" },
  { label: "Driver & Truck Assignment", to: "/business#fleet-assignments", icon: GitBranch, active: (l) => l.hash === "#fleet-assignments" },
  { label: "Available Jobs", to: "/business/jobs#open-jobs", icon: BriefcaseBusiness, active: (l) => l.pathname === "/business/jobs" && l.hash !== "#job-assignments" },
  { label: "Job Assignments", to: "/business/jobs#job-assignments", icon: GitBranch, active: (l) => l.pathname === "/business/jobs" && l.hash === "#job-assignments" },
  { label: "Live Tracking", to: "/business/tracking", icon: MapPin, active: (l) => l.pathname === "/business/tracking" },
  { label: "Driver Availability", to: "/business/drivers#driver-availability", icon: Users, active: (l) => l.pathname === "/business/drivers" && l.hash === "#driver-availability" },
  { label: "Fleet Finance", to: "/business#fleet-earnings", icon: Wallet, active: (l) => l.hash === "#fleet-earnings" },
  { label: "Maintenance", to: "/business/expenses", icon: Wrench, active: (l) => l.pathname === "/business/expenses" },
  { label: "Reports", to: "/business#fleet-reports", icon: ChartNoAxesCombined, active: (l) => l.hash === "#fleet-reports" },
  { label: "Subscriptions & Payments", to: "/business/wallet", icon: CreditCard, active: (l) => l.pathname === "/business/wallet" },
  { label: "Notifications", to: "/business/notifications", icon: Bell, active: (l) => l.pathname === "/business/notifications" },
  { label: "Settings", to: "/business/settings", icon: Settings, active: (l) => l.pathname === "/business/settings" },
];

export default function BusinessLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    setMobileOpen(false);
    if (!location.hash) return undefined;
    const id = decodeURIComponent(location.hash.slice(1));
    const timer = window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    return () => window.clearTimeout(timer);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    supabase.from("notifications").select("*", { count: "exact", head: true })
      .eq("user_id", user.id).eq("is_read", false)
      .then(({ count, error }) => {
        if (error) console.error("Fleet notification count unavailable:", error);
        if (active) setUnread(count || 0);
      });
    return () => { active = false; };
  }, [user?.id, location.pathname]);

  const signOut = () => { logout(false); navigate("/login"); };
  const sidebar = (
    <aside className="flex h-full w-[278px] shrink-0 flex-col bg-[#17294f] text-white shadow-xl">
      <Link to="/business" className="flex h-[76px] items-center gap-3 border-b border-white/10 px-5" aria-label="MoveZW Fleet Management dashboard">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
          <Truck className="h-6 w-6 text-[#ff922b]" strokeWidth={2.2} />
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block text-xl font-extrabold tracking-tight">Move<span className="text-[#ff922b]">ZW</span></span>
          <span className="mt-1 block text-[9px] font-bold tracking-[0.16em] text-blue-100">FLEET MANAGEMENT</span>
        </span>
      </Link>
      <div className="px-5 pb-2 pt-5 text-[10px] font-bold uppercase tracking-[0.18em] text-blue-200/70">Fleet workspace</div>
      <nav aria-label="Fleet management navigation" className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {NAV.map(({ label, to, icon: Icon, active }) => {
          const selected = active(location);
          return (
            <Link key={label} to={to} aria-current={selected ? "page" : undefined}
              className={`group flex min-h-10 items-center gap-3 rounded-lg border-l-[3px] px-3 text-[13px] font-medium transition-colors ${selected ? "border-[#ff922b] bg-[#2363d8] text-white shadow-md" : "border-transparent text-blue-50/85 hover:bg-white/10 hover:text-white"}`}>
              <Icon className={`h-[17px] w-[17px] shrink-0 ${selected ? "text-white" : "text-blue-200 group-hover:text-[#ffb15f]"}`} strokeWidth={1.9} />
              <span className="min-w-0 flex-1">{label}</span>
              {label === "Notifications" && unread > 0 && <span className="rounded-full bg-[#ff922b] px-1.5 py-0.5 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
            </Link>
          );
        })}
      </nav>
      <div className="space-y-1 border-t border-white/10 p-3">
        <Link to="/landing" className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-[13px] font-medium text-blue-50/80 hover:bg-white/10 hover:text-white">
          <ArrowLeft className="h-[17px] w-[17px]" /> Return to MoveZW
        </Link>
        <button type="button" onClick={signOut} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[13px] font-medium text-orange-200 hover:bg-white/10 hover:text-white">
          <LogOut className="h-[17px] w-[17px]" /> Logout
        </button>
      </div>
      <div className="border-t border-white/10 px-5 py-3 text-[10px] text-blue-100/60">Move Anything, Anywhere in Zimbabwe</div>
    </aside>
  );

  return (
    <div className="min-h-screen bg-[#f3f6fb]">
      <div className="fixed inset-y-0 left-0 z-30 hidden lg:block">{sidebar}</div>
      <div className="min-h-screen lg:pl-[278px]">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 shadow-sm backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} aria-label="Open fleet menu" className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-[#1e2f5e] hover:bg-slate-50 lg:hidden"><Menu className="h-5 w-5" /></button>
            <div className="hidden sm:block">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">MoveZW workspace</p>
              <p className="text-sm font-bold text-[#1e2f5e]">Fleet Management & Operations</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/business/notifications" aria-label="Notifications" className="relative flex h-9 w-9 items-center justify-center rounded-lg text-[#1e2f5e] hover:bg-slate-100">
              <Bell className="h-[18px] w-[18px]" />{unread > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[#ff922b] ring-2 ring-white" />}
            </Link>
            <AccountPortalSwitcher />
            <div className="hidden h-8 w-px bg-slate-200 md:block" />
            <div className="hidden text-right sm:block">
              <p className="max-w-[180px] truncate text-xs font-semibold text-[#1e2f5e]">{user?.full_name || user?.email || "Fleet Manager"}</p>
              <p className="text-[10px] text-slate-500">Fleet Manager</p>
            </div>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1e2f5e] text-xs font-bold text-white">{(user?.full_name || user?.email || "FM").split(/[ @]/).filter(Boolean).slice(0,2).map(v=>v[0]).join("").toUpperCase()}</span>
          </div>
        </header>
        <AnimatePresence mode="wait">
          <motion.main key={location.pathname} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="mx-auto w-full max-w-[1500px] pb-10">
            <Outlet />
          </motion.main>
        </AnimatePresence>
      </div>
      {mobileOpen && <div className="fixed inset-0 z-50 lg:hidden">
        <button type="button" aria-label="Close fleet menu" onClick={() => setMobileOpen(false)} className="absolute inset-0 bg-slate-950/50" />
        <div className="absolute inset-y-0 left-0">{sidebar}</div>
        <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close fleet menu" className="absolute left-[290px] top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#1e2f5e] shadow-lg"><X className="h-5 w-5" /></button>
      </div>}
    </div>
  );
}
