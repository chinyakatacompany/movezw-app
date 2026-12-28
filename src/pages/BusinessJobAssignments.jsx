import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BriefcaseBusiness, MapPin, RefreshCw, Search, Truck, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingScreen, ErrorState } from "@/components/shared/Loaders";
import PageHeader from "@/components/shared/PageHeader";
import { formatMoney, formatDate } from "@/lib/movezw";

const PAGE_SIZE = 20;
const FILTERS = [{id:"all",label:"All offers"},{id:"pending",label:"Awaiting customer"},{id:"accepted",label:"Accepted"},{id:"rejected",label:"Not accepted"}];
const ACTIVE = new Set(["confirmed","en_route_pickup","collected","in_transit","delivered","completed"]);
const badge = (status) => status === "accepted" ? "bg-emerald-50 text-emerald-700" : status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800";

export default function BusinessJobAssignments() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (nextPage = page, background = false) => {
    if (background) setRefreshing(true); else setLoading(true);
    setError(false);
    try {
      const { data, error: rpcError } = await supabase.rpc("fleet_business_assignments", { p_page: nextPage, p_page_size: PAGE_SIZE });
      if (rpcError) throw rpcError;
      const result = data || [];
      setRows(result);
      setTotal(Number(result[0]?.total_count || 0));
      setPage(nextPage);
    } catch (e) {
      console.error("Fleet job assignments failed:", e);
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [page, user?.id]);

  useEffect(() => { void load(1); }, [user?.id]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (filter === "all" || r.offer_status === filter) &&
      (!q || [r.cargo_type,r.customer_name,r.pickup_location,r.destination,r.driver_name,r.vehicle_plate_number,r.request_status]
        .some((v) => String(v || "").toLowerCase().includes(q))));
  }, [rows, filter, search]);

  if (loading) return <div className="p-5"><LoadingScreen label="Loading fleet job assignments…" /></div>;
  if (error) return <div className="p-5"><ErrorState message="We couldn't load your fleet job assignments." onRetry={() => load(page)} /></div>;

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return <div className="space-y-5 p-4 sm:p-6">
    <PageHeader title="Job Assignments" subtitle="Track every fleet offer sent to a customer and the delivery progress after acceptance." icon={BriefcaseBusiness}
      actions={<Button variant="outline" onClick={() => load(page,true)} disabled={refreshing} className="border-[#1e2f5e] text-[#1e2f5e]"><RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />Refresh</Button>} />
    <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Fleet offers</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{total}</p></div><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Awaiting customer</p><p className="mt-1 text-2xl font-bold text-amber-700">{rows.filter(r=>r.offer_status==="pending").length}</p></div><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Accepted offers on this page</p><p className="mt-1 text-2xl font-bold text-emerald-700">{rows.filter(r=>r.offer_status==="accepted").length}</p></div></div>
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap gap-2">{FILTERS.map(f=><button key={f.id} type="button" onClick={()=>setFilter(f.id)} className={`rounded-full px-3 py-2 text-xs font-semibold transition-colors ${filter===f.id?"bg-[#2363d8] text-white":"bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{f.label}</button>)}</div><div className="relative w-full sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/><Input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search customer, route, driver or truck…" className="pl-9"/></div></div>
    {!visible.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center"><BriefcaseBusiness className="mx-auto h-9 w-9 text-slate-300"/><h3 className="mt-3 font-semibold text-[#1e2f5e]">No matching fleet assignments</h3><p className="mt-1 text-sm text-slate-500">{total ? "Try another status filter or search term." : "When you propose a driver for a customer job, the offer and its progress will appear here."}</p><Link to="/business/jobs" className="mt-4 inline-flex text-sm font-semibold text-[#2363d8] hover:underline">Browse available jobs</Link></div>
    : <div className="grid gap-3">{visible.map((r)=><article key={r.offer_id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${badge(r.offer_status)}`}>{r.offer_status==="pending"?"Awaiting customer":r.offer_status==="accepted"?"Accepted":"Not accepted"}</span><span className="text-xs text-slate-500">Offer sent {formatDate(r.offer_created_at)}</span></div><h3 className="mt-2 font-bold text-[#1e2f5e]">{r.cargo_type || "Transport"} · {r.customer_name || "Customer"}</h3></div><div className="text-right"><p className="text-[10px] uppercase tracking-wide text-slate-400">Your offer</p><p className="text-lg font-extrabold text-[#1e2f5e]">{formatMoney(r.offer_price)}</p>{r.accepted_price && <p className="text-xs text-emerald-700">Accepted: {formatMoney(r.accepted_price)}</p>}</div></div><div className="mt-4 grid gap-4 md:grid-cols-[1.2fr_0.8fr]"><div className="space-y-2"><p className="flex items-start gap-2 text-sm text-slate-700"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#2363d8]"/><span><b className="text-[#1e2f5e]">{r.pickup_location}</b><span className="mx-2 text-slate-400">→</span><b className="text-[#1e2f5e]">{r.destination}</b></span></p><p className="text-xs text-slate-500">Customer job status: <span className="font-semibold capitalize text-slate-700">{String(r.request_status||"open").replaceAll("_"," ")}</span></p>{r.scheduled_date&&<p className="flex items-center gap-2 text-xs text-slate-500"><Clock3 className="h-3.5 w-3.5"/>Scheduled {formatDate(r.scheduled_date)}</p>}</div><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Proposed driver</p><p className="mt-1 font-semibold text-[#1e2f5e]">{r.driver_name || "Driver details unavailable"}</p><p className="mt-1 text-xs text-slate-500">{r.vehicle_type || "Vehicle not specified"}{r.vehicle_plate_number ? ` · ${r.vehicle_plate_number}` : ""}</p>{r.driver_phone&&<p className="mt-1 text-xs text-slate-500">{r.driver_phone}</p>}{r.eta_minutes&&<p className="mt-1 text-xs text-slate-500">Estimated arrival: {r.eta_minutes} min</p>}</div></div>{r.offer_status==="accepted"&&ACTIVE.has(r.request_status)&&<div className="mt-4 flex justify-end"><Link to={`/business/tracking?view=jobs`} className="inline-flex items-center gap-2 rounded-lg bg-[#2363d8] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1e2f5e]"><MapPin className="h-4 w-4"/>Open live tracking</Link></div>}</article>)}</div>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">Showing {total?(page-1)*PAGE_SIZE+1:0}–{Math.min(page*PAGE_SIZE,total)} of {total} fleet offers</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page<=1||refreshing} onClick={()=>load(page-1)}><ChevronLeft className="mr-1 h-4 w-4"/>Previous</Button><Button variant="outline" size="sm" disabled={page>=pages||refreshing} onClick={()=>load(page+1)}>Next<ChevronRight className="ml-1 h-4 w-4"/></Button></div></div>
  </div>;
}
