import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/api/supabaseClient";
import {
  Bell, LogOut, MessageCircle, Building2, LayoutDashboard,
  ClipboardList, Receipt, WalletCards, Menu, X, Users,
} from "lucide-react";

const navigation = [
  { to: "/business", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/business/jobs", label: "Available jobs", icon: ClipboardList },
  { to: "/business/expenses", label: "Expenses", icon: Receipt },
  { to: "/business/wallet", label: "Wallet & subscriptions", icon: WalletCards },
  { to: "/business/team", label: "Team access", icon: Users },
];

export default function BusinessLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [business, setBusiness] = useState(null);
  const [isOwner, setIsOwner] = useState(false);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    supabase
      .from("notifications")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_read", false)
      .then(({ count, error }) => {
        if (error) console.error("Failed to load unread count:", error);
        if (active) setUnread(count || 0);
      });
    return () => { active = false; };
  }, [user?.id, location.pathname]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    (async () => {
      const { data, error } = await supabase.rpc("my_fleet_businesses");
      if (error) {
        // Backward-compatible owner lookup while the staged membership migration
        // is not yet present in the deployed database.
        const { data: owned, error: ownerError } = await supabase.from("businesses")
          .select("id, owner_id, company_name, industry, status")
          .eq("owner_id", user.id).eq("status", "active")
          .order("created_at", { ascending: false }).limit(1);
        if (ownerError) console.error("Could not load fleet workspace:", ownerError);
        if (active) {
          const row = owned?.[0] || null;
          setBusiness(row);
          setIsOwner(Boolean(row));
        }
        return;
      }
      const row = (data || []).find((item) => item.status === "active") || null;
      if (active) {
        setBusiness(row);
        setIsOwner(Boolean(row && row.owner_id === user.id));
      }
    })();
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => { setMobileNavOpen(false); }, [location.pathname]);

  const handleLogout = async () => {
    await logout(false);
    navigate("/login");
  };

  const navLinks = (mobile = false) => navigation.filter(({ to }) => to !== "/business/wallet" || isOwner).map(({ to, label, icon: Icon, end }) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      onClick={() => mobile && setMobileNavOpen(false)}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
          isActive
            ? "bg-primary text-primary-foreground shadow-sm"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }`
      }
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span>{label}</span>
    </NavLink>
  ));

  return (
    <div className="min-h-screen bg-muted/30">
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <Link to="/business" className="flex items-center gap-3" aria-label="MoveZW Fleet Management">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary">
              <Building2 className="h-5 w-5 text-primary-foreground" />
            </div>
            <div className="leading-tight">
              <span className="block text-base font-bold tracking-tight text-foreground">MoveZW</span>
              <span className="text-[10px] font-bold tracking-wider text-primary">FLEET MANAGEMENT</span>
            </div>
          </Link>
          <div className="flex items-center gap-2">
            <Link to="/business/messages" aria-label="Messages" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted">
              <MessageCircle className="h-5 w-5" />
            </Link>
            <Link to="/business/notifications" aria-label="Notifications" className="relative flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted">
              <Bell className="h-5 w-5" />
              {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
            </Link>
            <button type="button" onClick={() => setMobileNavOpen((open) => !open)} aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted md:hidden">
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <button type="button" onClick={handleLogout} aria-label="Sign out" className="hidden h-9 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground sm:flex">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
      </header>

      {mobileNavOpen && (
        <div className="border-b border-border bg-background px-4 py-3 md:hidden">
          <nav className="grid gap-1">{navLinks(true)}</nav>
          <button type="button" onClick={handleLogout} className="mt-3 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted-foreground hover:bg-muted">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}

      <div className="mx-auto flex max-w-[1440px]">
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-64 shrink-0 border-r border-border bg-background/70 p-4 md:block">
          <p className="mb-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Fleet workspace</p>
          <nav className="grid gap-1">{navLinks()}</nav>
          <div className="mt-8 rounded-xl border border-border bg-card p-3">
            <p className="text-xs font-semibold text-foreground">MoveZW Fleet Management</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Manage your vehicles, drivers, deliveries and fleet wallet.</p>
          </div>
        </aside>
        <main className="min-w-0 flex-1 pb-10">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
            >
              <Outlet context={{ business, isOwner }} />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
