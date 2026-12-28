import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Clock3, MapPin, RefreshCw, Truck, PackageCheck, Radio } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import FleetTrackingMap from "@/components/FleetTrackingMap";
import PageHeader from "@/components/shared/PageHeader";
import { ErrorState, LoadingScreen } from "@/components/shared/Loaders";
import { Button } from "@/components/ui/button";

const HARARE = { lat: -17.8252, lng: 31.0335 };
const ACTIVE = new Set(["confirmed", "en_route_pickup", "collected", "in_transit"]);
const fresh = (at) => {
  const time = new Date(at || 0).getTime();
  return Number.isFinite(time) && time <= Date.now() + 30000 && Date.now() - time <= 120000;
};
const valid = (lat, lng) => Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))
  && Number(lat) >= -90 && Number(lat) <= 90 && Number(lng) >= -180 && Number(lng) <= 180;

export default function BusinessLiveTracking() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const businessRef = useRef(null);
  const [vehicles, setVehicles] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [view, setView] = useState(params.get("view") === "jobs" ? "jobs" : "vehicles");
  const [selected, setSelected] = useState(params.get("vehicle") || params.get("job") || null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(null);

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true); else setLoading(true);
    setError(false);
    try {
      let business = businessRef.current;
      if (!business) {
        const { data, error: e } = await supabase.from("businesses").select("id, company_name")
          .eq("owner_id", user.id).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (e) throw e; if (!data) throw new Error("No active fleet account");
        business = data; businessRef.current = data;
      }
      const [v, j] = await Promise.all([
        supabase.rpc("fleet_live_vehicle_locations", { p_business_id: business.id }),
        supabase.rpc("fleet_live_job_tracking", { p_business_id: business.id }),
      ]);
      if (v.error) throw v.error; if (j.error) throw j.error;
      setVehicles(v.data || []); setJobs(j.data || []); setLastRefresh(new Date());
    } catch (e) { console.error("Fleet tracking refresh failed:", e); setError(true); }
    finally { setLoading(false); setRefreshing(false); }
  }, [user?.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(true); }, 30000);
    const visible = () => { if (document.visibilityState === "visible") void load(true); };
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [load]);

  const activeJobs = useMemo(() => jobs.filter((j) => ACTIVE.has(j.job_status)), [jobs]);
  const source = view === "vehicles" ? vehicles : activeJobs;
  const live = useMemo(() => source.filter((x) => view === "vehicles"
    ? x.vehicle_status === "active" && valid(x.latitude, x.longitude) && fresh(x.last_location_at)
    : valid(x.latitude, x.longitude) && fresh(x.location_updated_at)), [source, view]);
  const current = source.find((x) => (view === "vehicles" ? x.vehicle_id : x.job_id) === selected) || null;
  const mapMarkers = useMemo(() => {
    const ordered = [...live].sort((a,b) => ((view === "vehicles" ? b.vehicle_id : b.job_id) === selected ? 1 : 0) - ((view === "vehicles" ? a.vehicle_id : a.job_id) === selected ? 1 : 0));
    return ordered.map((x) => view === "vehicles" ? ({
      id: x.vehicle_id, lat: Number(x.latitude), lng: Number(x.longitude),
      label: `${x.plate_number} · ${x.driver_name || "No driver"}`, color: "#1e2f5e",
    }) : ({
      id: x.job_id, lat: Number(x.latitude), lng: Number(x.longitude),
      label: `${x.vehicle_plate_number || "Fleet vehicle"} · ${x.pickup_location || "Pickup"} → ${x.destination || "Destination"}`, color: "#2363d8",
    }));
  }, [live, selected, view]);

  const selectView = (next) => { setView(next); setSelected(null); setParams(next === "jobs" ? { view: "jobs" } : {}); };
  const selectItem = (id) => { setSelected(id); setParams(view === "jobs" ? (id ? { view: "jobs", job: id } : { view: "jobs" }) : (id ? { vehicle: id } : {})); };

  if (loading) return <div className="p-5"><LoadingScreen label="Loading live fleet tracking…" /></div>;
  if (error && !vehicles.length && !jobs.length) return <div className="p-5"><ErrorState message="We couldn't load fleet tracking." onRetry={() => { void load(); }} /></div>;

  const liveSelected = current && live.some((item) => (view === "vehicles" ? item.vehicle_id : item.job_id) === selected);
  return <div className="space-y-5 p-4 sm:p-6">
    <PageHeader title="Live Tracking" subtitle="Monitor your fleet vehicles and active customer deliveries in real time." icon={MapPin}
      actions={<Button variant="outline" onClick={() => { void load(true); }} disabled={refreshing} className="border-[#1e2f5e] text-[#1e2f5e]"><RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />Refresh</Button>} />
    {error && <div role="alert" className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-800">Some tracking data could not be refreshed. Showing the last loaded locations.</div>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        <button type="button" onClick={() => selectView("vehicles")} aria-pressed={view === "vehicles"} className={`rounded-lg px-4 py-2 text-sm font-semibold ${view === "vehicles" ? "bg-[#2363d8] text-white" : "text-slate-600 hover:bg-slate-100"}`}>Vehicles ({vehicles.length})</button>
        <button type="button" onClick={() => selectView("jobs")} aria-pressed={view === "jobs"} className={`rounded-lg px-4 py-2 text-sm font-semibold ${view === "jobs" ? "bg-[#2363d8] text-white" : "text-slate-600 hover:bg-slate-100"}`}>Active Jobs ({activeJobs.length})</button>
      </div>
      <p className="flex items-center gap-2 text-xs text-slate-500"><Radio className="h-4 w-4 text-emerald-600" /> Refreshes every 30 seconds{lastRefresh ? ` · Updated ${lastRefresh.toLocaleTimeString()}` : ""}</p>
    </div>
    <div className="rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-xs leading-relaxed text-blue-950">
      Only fresh GPS reports from verified fleet drivers and active fleet deliveries are displayed. Coordinates older than two minutes or outside valid GPS ranges are hidden.
    </div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.75fr)]">
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
        <FleetTrackingMap markers={mapMarkers} />
        {!mapMarkers.length && <div className="p-4 text-center text-sm text-slate-500">{view === "vehicles" ? "No fleet vehicles are currently reporting a fresh GPS position." : "No active fleet jobs are currently reporting a fresh GPS position."}</div>}
        <div className="flex items-center gap-4 px-3 pb-2 pt-1 text-[11px] text-slate-500"><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-emerald-500" />Live GPS</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-slate-400" />Stale/offline locations hidden</span></div>
      </section>
      <aside className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 p-4"><h2 className="font-semibold text-[#1e2f5e]">{view === "vehicles" ? "Fleet Vehicles" : "Active Deliveries"}</h2><p className="mt-1 text-xs text-slate-500">Select an item to view details on the map.</p></div>
        {selected && <button type="button" onClick={() => selectItem(null)} className="w-full border-b border-slate-100 px-4 py-2 text-left text-xs font-semibold text-[#2363d8] hover:bg-blue-50">Show all vehicles on map</button>}
        <div className="max-h-[440px] divide-y divide-slate-100 overflow-y-auto">
          {source.length ? source.map((item) => {
            const id = view === "vehicles" ? item.vehicle_id : item.job_id;
            const isLive = live.some((x) => (view === "vehicles" ? x.vehicle_id : x.job_id) === id);
            const label = view === "vehicles" ? item.plate_number : `${item.vehicle_plate_number || "Fleet job"} · ${item.pickup_location || "Pickup"} → ${item.destination || "Destination"}`;
            const when = view === "vehicles" ? item.last_location_at : item.location_updated_at;
            return <button key={id} type="button" onClick={() => selectItem(id)} aria-pressed={selected === id} className={`w-full px-4 py-3 text-left hover:bg-slate-50 ${selected === id ? "bg-blue-50/70" : ""}`}>
              <div className="flex items-start gap-3"><span className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-lg ${isLive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{view === "vehicles" ? <Truck className="h-4 w-4" /> : <PackageCheck className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-[#1e2f5e]">{label}</span><span className="mt-1 block truncate text-xs text-slate-500">{item.driver_name || "No driver assigned"}</span><span className={`mt-1 block text-[11px] font-semibold ${isLive ? "text-emerald-700" : "text-orange-700"}`}>{isLive ? "Live now" : when ? "GPS is stale" : "Waiting for GPS"}</span></span>
              </div>
            </button>;
          }) : <p className="p-6 text-center text-sm text-slate-500">Nothing to display yet.</p>}
        </div>
        {current && <div className="border-t border-slate-100 bg-slate-50 p-4">
          <h3 className="text-sm font-bold text-[#1e2f5e]">{view === "vehicles" ? current.plate_number : current.cargo_type || "Customer delivery"}</h3>
          <p className="mt-1 text-xs text-slate-600">Driver: {current.driver_name || "Not assigned"}</p>
          {view === "jobs" && <p className="mt-1 text-xs text-slate-600">{current.pickup_location} → {current.destination}</p>}
          <p className={`mt-2 text-xs font-semibold ${liveSelected ? "text-emerald-700" : "text-orange-700"}`}>{liveSelected ? "Fresh location available" : "Location is not currently available"}</p>
          {liveSelected && <p className="mt-1 text-[11px] text-slate-500">GPS: {Number(current.latitude).toFixed(5)}, {Number(current.longitude).toFixed(5)}</p>}
        </div>}
      </aside>
    </div>
  </div>;
}
