import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, MapPin, Package, Truck } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingScreen, ErrorState } from "@/components/shared/Loaders";
import PageHeader from "@/components/shared/PageHeader";
import { formatMoney, formatDate } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";

export default function BusinessJobs() {
  const { user } = useAuth();
  const [jobs, setJobs] = useState([]);
  const [assignedJobs, setAssignedJobs] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [assignments, setAssignments] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [savingId, setSavingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const { data: business, error: businessError } = await supabase.from("businesses")
        .select("id").eq("owner_id", user.id).eq("status", "active")
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (businessError) throw businessError;
      if (!business) throw new Error("No active fleet account was found.");
      const [openResult, driverResult, assignedResult] = await Promise.all([
        supabase.rpc("fleet_open_jobs"),
        supabase.rpc("fleet_eligible_drivers"),
        supabase.rpc("fleet_business_jobs", { p_business_id: business.id }),
      ]);
      const failure = [openResult, driverResult, assignedResult].find((result) => result.error);
      if (failure) throw failure.error;
      setJobs(openResult.data || []);
      setDrivers(driverResult.data || []);
      setAssignedJobs(assignedResult.data || []);
    } catch (loadError) {
      console.error("Could not load fleet job data:", loadError);
      setError(true);
    }
    setLoading(false);
  }, [user?.id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (loading || !window.location.hash) return undefined;
    const anchor = decodeURIComponent(window.location.hash.slice(1));
    const timer = window.setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const submitOffer = async (job) => {
    const offer = assignments[job.id] || {};
    if (!offer.rosterId || !Number(offer.price) || Number(offer.price) <= 0) {
      toast({ title: "Choose a driver and enter a valid price", variant: "destructive" });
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
      toast({ title: "Could not propose this fleet assignment", description: offerError.message, variant: "destructive" });
    } else {
      setJobs((current) => current.filter((item) => item.id !== job.id));
      toast({ title: "Fleet offer sent", description: "The customer will review the driver's offer." });
    }
    setSavingId(null);
  };

  if (loading) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><LoadingScreen label="Loading open jobs…" /></div>;
  if (error) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><ErrorState message="We couldn't load open jobs or eligible drivers." onRetry={load} /></div>;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      <Link to="/business" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Fleet dashboard
      </Link>
      <section id="job-assignments" className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3"><div><h2 className="font-bold text-[#1e2f5e]">Job Assignments</h2><p className="mt-1 text-xs text-slate-500">Customer jobs assigned to your fleet.</p></div><span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[#2363d8]">{assignedJobs.length} fleet jobs</span></div>
        {assignedJobs.length ? <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs">
          <thead><tr className="border-b border-slate-100 text-slate-500"><th className="pb-3 pr-3">Job / Cargo</th><th className="pb-3 pr-3">Route</th><th className="pb-3 pr-3">Status</th><th className="pb-3 pr-3 text-right">Amount</th><th className="pb-3 text-right">Action</th></tr></thead>
          <tbody>{assignedJobs.slice(0,30).map((job) => <tr key={job.id} className="border-b border-slate-50 last:border-0">
            <td className="py-3 pr-3"><p className="font-semibold text-[#1e2f5e]">{job.cargo_type || "Transport"}</p><p className="mt-0.5 text-[10px] text-slate-500">{job.customer_name || "Customer"} · {formatDate(job.created_at)}</p></td>
            <td className="py-3 pr-3 text-slate-600">{job.pickup_location} → {job.destination}</td>
            <td className="py-3 pr-3"><span className="rounded-full bg-blue-50 px-2 py-1 font-semibold capitalize text-blue-700">{String(job.status || "pending").replaceAll("_", " ")}</span></td>
            <td className="py-3 pr-3 text-right font-semibold text-[#1e2f5e]">{formatMoney(job.accepted_price || job.budget)}</td>
            <td className="py-3 text-right"><Link to={`/business/tracking?view=jobs&job=${job.id}`} className="font-bold text-[#2363d8] hover:underline">Track</Link></td>
          </tr>)}</tbody>
        </table></div> : <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">No customer jobs have been assigned to this fleet yet.</p>}
      </section>
      <div id="open-jobs" className="scroll-mt-20"><PageHeader title="Available Jobs" subtitle="Review open customer requests and propose an eligible, online fleet driver." icon={Package} /></div>
      {!drivers.length && (
        <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          No eligible drivers are available. A driver must sign up with their invited email, be approved, and be online.
        </div>
      )}
      {!jobs.length ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-muted-foreground">There are no open transport jobs right now.</div>
      ) : (
        <div className="grid gap-4">
          {jobs.map((job) => {
            const assignment = assignments[job.id] || {};
            return (
              <article key={job.id} className="rounded-2xl border border-border bg-card p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-semibold">{job.cargo_type || "Transport"} · {job.customer_name || "Customer"}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">Posted {formatDate(job.created_at)}</p>
                  </div>
                  <p className="font-semibold text-primary">Budget {formatMoney(job.budget)}</p>
                </div>
                <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                  <p className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{job.pickup_location} → {job.destination}</p>
                  <p className="flex items-center gap-2"><Truck className="h-4 w-4 text-primary" />{job.cargo_weight || "Weight not specified"}</p>
                  {job.cargo_description && <p className="text-muted-foreground sm:col-span-2">{job.cargo_description}</p>}
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-[1.5fr_1fr_1fr_auto] sm:items-end">
                  <div className="space-y-2">
                    <Label htmlFor={`driver-${job.id}`}>Eligible driver</Label>
                    <select
                      id={`driver-${job.id}`}
                      value={assignment.rosterId || ""}
                      onChange={(event) => setAssignments((current) => ({ ...current, [job.id]: { ...current[job.id], rosterId: event.target.value } }))}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                      disabled={!drivers.length}
                    >
                      <option value="">Choose a driver</option>
                      {drivers.map((driver) => <option key={driver.roster_id} value={driver.roster_id}>{driver.full_name} · {driver.vehicle_type}</option>)}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`price-${job.id}`}>Offer price</Label>
                    <Input id={`price-${job.id}`} type="number" min="0.01" step="0.01" value={assignment.price || ""} onChange={(event) => setAssignments((current) => ({ ...current, [job.id]: { ...current[job.id], price: event.target.value } }))} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`eta-${job.id}`}>ETA (minutes)</Label>
                    <Input id={`eta-${job.id}`} type="number" min="1" step="1" value={assignment.eta || ""} onChange={(event) => setAssignments((current) => ({ ...current, [job.id]: { ...current[job.id], eta: event.target.value } }))} />
                  </div>
                  <Button onClick={() => submitOffer(job)} disabled={!drivers.length || savingId === job.id}>
                    {savingId === job.id ? "Sending…" : "Propose driver"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
