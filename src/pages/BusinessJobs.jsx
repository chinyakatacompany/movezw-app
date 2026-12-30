import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Package, RefreshCw, Search, Truck, CalendarDays, ChevronLeft, ChevronRight, ChevronDown, BellRing, Volume2 } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingScreen, ErrorState } from "@/components/shared/Loaders";
import PageHeader from "@/components/shared/PageHeader";
import { formatMoney, formatDate } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";
import { playFleetJobRingtone, stopFleetJobRingtone } from "@/lib/sound";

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
  const [expandedJobId, setExpandedJobId] = useState(null);
  const [ringtoneEnabled, setRingtoneEnabled] = useState(() => {
    try { return localStorage.getItem("movezw-fleet-job-ringtone") === "on"; } catch { return false; }
  });
  const seenJobIds = useRef(null);
  const ringtoneEnabledRef = useRef(ringtoneEnabled);
  const pageRef = useRef(page);

  useEffect(() => { ringtoneEnabledRef.current = ringtoneEnabled; }, [ringtoneEnabled]);
  useEffect(() => { pageRef.current = page; }, [page]);

  const load = useCallback(async (nextPage = page, background = false) => {
    if (background) setRefreshing(true); else setLoading(true);
    setError(false);
    try {
      // Load customer jobs independently so an optional driver lookup failure
      // never hides successfully returned jobs.
      const jobsResult = await supabase.rpc("fleet_available_jobs", { p_page: nextPage, p_page_size: PAGE_SIZE });
      if (jobsResult.error) throw jobsResult.error;
      const rows = jobsResult.data || [];
      const nextIds = new Set(rows.map((job) => job.id));
      if (seenJobIds.current === null) {
        seenJobIds.current = nextIds;
      } else {
        const hasNewJobs = rows.some((job) => !seenJobIds.current.has(job.id));
        if (background && hasNewJobs && ringtoneEnabledRef.current) void playFleetJobRingtone();
        seenJobIds.current = new Set([...seenJobIds.current, ...nextIds]);
      }
      setJobs(rows);
      setTotal(Number(rows[0]?.total_count || 0));
      const driverResult = await supabase.rpc("fleet_eligible_drivers");
      if (driverResult.error) {
        console.warn("Eligible fleet drivers are temporarily unavailable:", driverResult.error);
        setDrivers([]);
        setDriverError("Customer jobs are available to browse, but the eligible driver list could not be loaded. You cannot submit a fleet offer until this is resolved.");
      } else {
        setDrivers(driverResult.data || []);
        setDriverError("");
      }
      setPage(nextPage);
    } catch (e) {
      console.error("Fleet available jobs failed:", e);
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [page, user?.id]);

  useEffect(() => {
    void load(1);
    const channel = supabase.channel(`fleet-available-jobs-${user?.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "transport_requests" }, () => { void load(pageRef.current, true); })
      .subscribe();
    const refreshOnResume = () => {
      if (document.visibilityState === "visible") void load(pageRef.current, true);
    };
    const poll = window.setInterval(refreshOnResume, 30000);
    window.addEventListener("focus", refreshOnResume);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", refreshOnResume);
      void supabase.removeChannel(channel);
      stopFleetJobRingtone();
    };
  }, [user?.id]);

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
    <PageHeader title="Available Jobs" subtitle="Choose a customer job, review the route and budget, then expand it to prepare your fleet offer." icon={Package}
      actions={<div className="flex flex-wrap gap-2">
        <Button type="button" variant={ringtoneEnabled ? "default" : "outline"} onClick={() => {
          const next = !ringtoneEnabled;
          setRingtoneEnabled(next);
          try { localStorage.setItem("movezw-fleet-job-ringtone", next ? "on" : "off"); } catch {}
          if (next) void playFleetJobRingtone();
          toast({ title: next ? "Loud job ringtone enabled" : "Job ringtone muted", description: next ? "New jobs will ring while this page is open. Keep your device volume up." : "You will still see new jobs on the board." });
        }} className={ringtoneEnabled ? "bg-[#2363d8] text-white" : "border-[#1e2f5e] text-[#1e2f5e]"}>
          <BellRing className="mr-2 h-4 w-4" />{ringtoneEnabled ? "Ringtone on" : "Enable loud ringtone"}
        </Button>
        <Button variant="outline" onClick={stopFleetJobRingtone} className="border-amber-300 text-amber-800">Stop ringtone</Button>
        <Button variant="outline" onClick={() => load(page, true)} disabled={refreshing} className="border-[#1e2f5e] text-[#1e2f5e]"><RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />Refresh</Button>
      </div>} />
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-xl border border-blue-100 bg-white p-4"><p className="text-xs font-medium text-slate-500">Open customer jobs</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{total}</p></div>
      <div className="rounded-xl border border-blue-100 bg-white p-4"><p className="text-xs font-medium text-slate-500">Approved online fleet drivers</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{drivers.length}</p></div>
      <div className="rounded-xl border border-blue-100 bg-white p-4"><p className="text-xs font-medium text-slate-500">Showing page</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{page} <span className="text-sm font-medium text-slate-400">of {pages}</span></p></div>
    </div>
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="font-semibold text-[#1e2f5e]">Customer job board</h2><p className="mt-1 text-xs text-slate-500">All currently open customer requests, newest first. No vehicle-size filter is applied here.</p></div>
      <div className="relative w-full sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter this page by route or cargo…" className="pl-9" /></div>
    </div>
    {driverError && <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">{driverError}</div>}{!driverError && !drivers.length && <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">You can browse all open customer jobs, but cannot submit a fleet offer until at least one linked, verified and online driver is available.</div>}
    {!visibleJobs.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center"><Package className="mx-auto h-9 w-9 text-slate-300" /><h3 className="mt-3 font-semibold text-[#1e2f5e]">{jobs.length ? "No matching jobs on this page" : "No open customer jobs right now"}</h3><p className="mt-1 text-sm text-slate-500">{jobs.length ? "Try another search term or move to another page." : "New customer transport requests will appear here when they are posted and open."}</p></div>
    : <div className="grid gap-3 sm:grid-cols-2">
      {visibleJobs.map((job) => {
        const form = offers[job.id] || {};
        const expanded = expandedJobId === job.id;
        return <article key={job.id} className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${expanded ? "border-[#2363d8] ring-1 ring-[#2363d8]/20 sm:col-span-2" : "border-slate-200 hover:border-blue-200"}`}>
          <button type="button" aria-expanded={expanded} aria-controls={`fleet-job-details-${job.id}`}
            onClick={() => setExpandedJobId(expanded ? null : job.id)}
            className="w-full p-4 text-left sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-blue-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#2363d8]">Open job</span>
                  <span className="text-[10px] text-slate-400">Posted {formatDate(job.created_at)}</span>
                </div>
                <h3 className="mt-2 truncate text-base font-bold text-[#1e2f5e]">{job.cargo_type || "Transport request"}</h3>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer budget</p>
                <p className="text-xl font-extrabold text-[#1e2f5e]">{formatMoney(job.budget)}</p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-[1fr_auto] items-center gap-3">
              <div className="min-w-0 space-y-2">
                <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[#1e2f5e]"><MapPin className="h-4 w-4 shrink-0 text-[#2363d8]" /><span className="truncate">{job.pickup_location || "Pickup not specified"}</span></p>
                <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[#1e2f5e]"><MapPin className="h-4 w-4 shrink-0 text-[#ff922b]" /><span className="truncate">{job.destination || "Destination not specified"}</span></p>
              </div>
              <div className="flex max-w-[130px] flex-col items-end gap-1">
                <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-right text-[11px] font-semibold text-slate-700"><Truck className="mr-1 inline h-3.5 w-3.5" />{job.vehicle_category || "Truck size flexible"}</span>
                {job.cargo_weight && <span className="text-[10px] text-slate-500">{job.cargo_weight}</span>}
                <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#2363d8]">{expanded ? "Hide details" : "View details & bid"}<ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} /></span>
              </div>
            </div>
          </button>
          {expanded && <div id={`fleet-job-details-${job.id}`} className="border-t border-slate-100 p-4 sm:p-5">
            <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1.5"><Truck className="mr-1 inline h-3.5 w-3.5" />{job.vehicle_category || "Vehicle type flexible"}</span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1.5"><Package className="mr-1 inline h-3.5 w-3.5" />{job.cargo_weight || "Weight not specified"}</span>
                  {job.road_distance_km ? <span className="rounded-lg bg-slate-100 px-2.5 py-1.5">{Number(job.road_distance_km).toFixed(1)} km</span> : null}
                </div>
                <p className="text-sm text-slate-600">Customer: <span className="font-semibold text-[#1e2f5e]">{job.customer_name || "MoveZW customer"}</span></p>
                {job.cargo_description && <p className="rounded-lg bg-blue-50/70 p-3 text-sm leading-relaxed text-slate-700">{job.cargo_description}</p>}
                {job.scheduled_date && <p className="flex items-center gap-2 text-xs text-slate-500"><CalendarDays className="h-4 w-4" />Scheduled: {formatDate(job.scheduled_date)}</p>}
              </div>
              <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
                <h4 className="font-semibold text-[#1e2f5e]">Bid for this job</h4>
                <p className="mt-1 text-xs text-slate-500">Select an eligible fleet driver and submit your proposed price.</p>
                <div className="mt-3 space-y-3">
                  <div className="space-y-1.5"><Label htmlFor={`driver-${job.id}`}>Available driver</Label><select id={`driver-${job.id}`} value={form.rosterId || ""} onChange={(e) => setOffers((p) => ({ ...p, [job.id]: { ...p[job.id], rosterId: e.target.value } }))} disabled={!drivers.length || form.sent} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="">Select approved online driver</option>{drivers.map((d) => <option key={d.roster_id} value={d.roster_id}>{d.full_name} · {d.vehicle_type}</option>)}</select></div>
                  <div className="grid grid-cols-2 gap-2"><div className="space-y-1.5"><Label htmlFor={`price-${job.id}`}>Bid price (USD)</Label><Input id={`price-${job.id}`} type="number" min="0.01" step="0.01" placeholder="0.00" value={form.price || ""} disabled={form.sent} onChange={(e) => setOffers((p) => ({ ...p, [job.id]: { ...p[job.id], price: e.target.value } }))} /></div><div className="space-y-1.5"><Label htmlFor={`eta-${job.id}`}>ETA (minutes)</Label><Input id={`eta-${job.id}`} type="number" min="1" step="1" placeholder="Optional" value={form.eta || ""} disabled={form.sent} onChange={(e) => setOffers((p) => ({ ...p, [job.id]: { ...p[job.id], eta: e.target.value } }))} /></div></div>
                  <Button onClick={() => submitOffer(job)} disabled={!drivers.length || form.sent || savingId === job.id} className="w-full bg-[#2363d8] text-white hover:bg-[#1e2f5e]">{savingId === job.id ? "Sending bid…" : form.sent ? "Bid sent" : "Submit bid"}</Button>
                  {!drivers.length && <p className="text-xs text-amber-800">A linked, verified and online driver is required before you can bid.</p>}
                </div>
              </div>
            </div>
          </div>}
        </article>;
      })}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">Showing {total ? (page - 1) * PAGE_SIZE + 1 : 0}–{Math.min(page * PAGE_SIZE, total)} of {total} open jobs</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1 || refreshing} onClick={() => load(page - 1)}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button><Button variant="outline" size="sm" disabled={page >= pages || refreshing} onClick={() => load(page + 1)}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button></div></div>
  </div>;
}
