import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MapPin, Package, RefreshCw, Search, Truck, CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingScreen, ErrorState } from "@/components/shared/Loaders";
import PageHeader from "@/components/shared/PageHeader";
import { formatMoney, formatDate } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";

const PAGE_SIZE = 20;

export default function BusinessJobs() {
  const { user } = useAuth();
  const [jobs, setJobs] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [offers, setOffers] = useState({});
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [driverError, setDriverError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [savingId, setSavingId] = useState(null);

  const load = useCallback(async (nextPage = page, background = false) => {
    if (background) setRefreshing(true); else setLoading(true);
    setError(false);
    try {
      // The customer job board must remain usable even if the optional
      // eligible-driver lookup fails. Previously Promise.all made one driver
      // RPC error hide successfully loaded customer jobs.
      const jobsResult = await supabase.rpc("fleet_available_jobs", {
        p_page: nextPage,
        p_page_size: PAGE_SIZE,
      });
      if (jobsResult.error) throw jobsResult.error;
      const rows = jobsResult.data || [];
      setJobs(rows);
      setTotal(Number(rows[0]?.total_count || 0));
      setPage(nextPage);

      const driverResult = await supabase.rpc("fleet_eligible_drivers");
      if (driverResult.error) {
        console.error("Fleet eligible drivers unavailable:", driverResult.error);
        setDrivers([]);
        setDriverError("Your open jobs are available to browse, but the driver list could not be loaded. You can still review customer jobs; contact MoveZW support if this continues.");
      } else {
        setDrivers(driverResult.data || []);
        setDriverError("");
      }
    } catch (e) {
      console.error("Fleet available jobs failed:", e);
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [page, user?.id]);

  useEffect(() => { void load(1); }, [user?.id]);

  const visibleJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((job) => [job.cargo_type, job.customer_name, job.pickup_location, job.destination, job.cargo_description, job.vehicle_category]
      .some((value) => String(value || "").toLowerCase().includes(q)));
  }, [jobs, search]);

  const submitOffer = async (job) => {
    const offer = offers[job.id] || {};
    if (!offer.rosterId || !Number.isFinite(Number(offer.price)) || Number(offer.price) <= 0) {
      toast({ title: "Choose a driver and enter a valid offer price", variant: "destructive" });
      return;
    }
    setSavingId(job.id);
    const { error: offerError } = await supabase.rpc("create_fleet_assignment", {
      p_request_id: job.id,
      p_roster_id: offer.rosterId,
      p_price: Number(offer.price),
      p_eta_minutes: offer.eta ? Number(offer.eta) : null,
    });
    if (offerError) {
      toast({ title: "Could not send fleet offer", description: offerError.message, variant: "destructive" });
    } else {
      toast({ title: "Fleet offer sent", description: "The customer can now review and respond to your proposed driver and price." });
      setOffers((current) => ({ ...current, [job.id]: { ...current[job.id], sent: true } }));
      await load(page, true);
    }
    setSavingId(null);
  };

  if (loading) return <div className="p-5"><LoadingScreen label="Loading customer jobs…" /></div>;
  if (error) return <div className="p-5"><ErrorState message="We couldn't load customer jobs or eligible fleet drivers." onRetry={() => load(page)} /></div>;

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return <div className="space-y-5 p-4 sm:p-6">
    <PageHeader title="Available Jobs" subtitle="Browse customer transport requests that are open for fleet offers across MoveZW." icon={Package}
      actions={<Button variant="outline" onClick={() => load(page, true)} disabled={refreshing} className="border-[#1e2f5e] text-[#1e2f5e]"><RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />Refresh</Button>} />
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-xl border border-blue-100 bg-white p-4"><p className="text-xs font-medium text-slate-500">Open customer jobs</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{total}</p></div>
      <div className="rounded-xl border border-blue-100 bg-white p-4"><p className="text-xs font-medium text-slate-500">Approved online fleet drivers</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{drivers.length}</p></div>
      <div className="rounded-xl border border-blue-100 bg-white p-4"><p className="text-xs font-medium text-slate-500">Showing page</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{page} <span className="text-sm font-medium text-slate-400">of {pages}</span></p></div>
    </div>
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="font-semibold text-[#1e2f5e]">Customer job board</h2><p className="mt-1 text-xs text-slate-500">All currently open customer requests, newest first. No vehicle-size filter is applied here.</p></div>
      <div className="relative w-full sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter this page by route or cargo…" className="pl-9" /></div>
    </div>
    {driverError && <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">{driverError}</div>}
    {!driverError && !drivers.length && <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">You can browse all open customer jobs, but cannot submit a fleet offer until at least one linked, verified and online driver is available.</div>}
    {!visibleJobs.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center"><Package className="mx-auto h-9 w-9 text-slate-300" /><h3 className="mt-3 font-semibold text-[#1e2f5e]">{jobs.length ? "No matching jobs on this page" : "No open customer jobs right now"}</h3><p className="mt-1 text-sm text-slate-500">{jobs.length ? "Try another search term or move to another page." : "New customer transport requests will appear here when they are posted and open."}</p></div>
    : <div className="grid gap-4">
      {visibleJobs.map((job) => {
        const form = offers[job.id] || {};
        return <article key={job.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/70 p-4 sm:p-5">
            <div><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-blue-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#2363d8]">Open customer job</span><span className="text-xs text-slate-500">Posted {formatDate(job.created_at)}</span></div><h3 className="mt-2 text-base font-bold text-[#1e2f5e]">{job.cargo_type || "Transport request"}</h3><p className="mt-1 text-sm text-slate-600">Customer: {job.customer_name || "MoveZW customer"}</p></div>
            <div className="text-left sm:text-right"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer budget</p><p className="text-xl font-extrabold text-[#1e2f5e]">{formatMoney(job.budget)}</p></div>
          </div>
          <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[1.1fr_0.9fr]">
            <div className="space-y-3">
              <div className="flex items-start gap-3"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#2363d8]" /><div className="text-sm"><p className="font-semibold text-[#1e2f5e]">{job.pickup_location || "Pickup not specified"}</p><p className="my-1 text-xs text-slate-400">TO</p><p className="font-semibold text-[#1e2f5e]">{job.destination || "Destination not specified"}</p></div></div>
              <div className="flex flex-wrap gap-2 text-xs text-slate-600"><span className="rounded-lg bg-slate-100 px-2.5 py-1.5"><Truck className="mr-1 inline h-3.5 w-3.5" />{job.vehicle_category || "Vehicle type flexible"}</span><span className="rounded-lg bg-slate-100 px-2.5 py-1.5"><Package className="mr-1 inline h-3.5 w-3.5" />{job.cargo_weight || "Weight not specified"}</span>{job.road_distance_km ? <span className="rounded-lg bg-slate-100 px-2.5 py-1.5">{Number(job.road_distance_km).toFixed(1)} km</span> : null}</div>
              {job.cargo_description && <p className="rounded-lg bg-blue-50/70 p-3 text-sm leading-relaxed text-slate-700">{job.cargo_description}</p>}
              {job.scheduled_date && <p className="flex items-center gap-2 text-xs text-slate-500"><CalendarDays className="h-4 w-4" />Scheduled: {formatDate(job.scheduled_date)}</p>}
            </div>
            <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
              <h4 className="font-semibold text-[#1e2f5e]">Propose a fleet driver</h4><p className="mt-1 text-xs text-slate-500">The customer will receive this driver and price as an offer.</p>
              <div className="mt-3 space-y-3">
                <div className="space-y-1.5"><Label htmlFor={`driver-${job.id}`}>Available driver</Label><select id={`driver-${job.id}`} value={form.rosterId || ""} onChange={(e) => setOffers((p) => ({ ...p, [job.id]: { ...p[job.id], rosterId: e.target.value } }))} disabled={!drivers.length || form.sent} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="">Select approved online driver</option>{drivers.map((d) => <option key={d.roster_id} value={d.roster_id}>{d.full_name} · {d.vehicle_type}</option>)}</select></div>
                <div className="grid grid-cols-2 gap-2"><div className="space-y-1.5"><Label htmlFor={`price-${job.id}`}>Offer price (USD)</Label><Input id={`price-${job.id}`} type="number" min="0.01" step="0.01" placeholder="0.00" value={form.price || ""} disabled={form.sent} onChange={(e) => setOffers((p) => ({ ...p, [job.id]: { ...p[job.id], price: e.target.value } }))} /></div><div className="space-y-1.5"><Label htmlFor={`eta-${job.id}`}>ETA (minutes)</Label><Input id={`eta-${job.id}`} type="number" min="1" step="1" placeholder="Optional" value={form.eta || ""} disabled={form.sent} onChange={(e) => setOffers((p) => ({ ...p, [job.id]: { ...p[job.id], eta: e.target.value } }))} /></div></div>
                <Button onClick={() => submitOffer(job)} disabled={!drivers.length || form.sent || savingId === job.id} className="w-full bg-[#2363d8] text-white hover:bg-[#1e2f5e]">{savingId === job.id ? "Sending offer…" : form.sent ? "Offer sent" : "Send fleet offer"}</Button>
              </div>
            </div>
          </div>
        </article>;
      })}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">Showing {total ? (page - 1) * PAGE_SIZE + 1 : 0}–{Math.min(page * PAGE_SIZE, total)} of {total} open jobs</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1 || refreshing} onClick={() => load(page - 1)}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button><Button variant="outline" size="sm" disabled={page >= pages || refreshing} onClick={() => load(page + 1)}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button></div></div>
  </div>;
}
