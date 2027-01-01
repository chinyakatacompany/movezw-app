import React, { useEffect, useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import {
  Package, CheckCircle2, Gauge, DollarSign, Truck, Users, Wrench, Plus, X, Building2, TrendingUp, Activity, MapPin, ShieldCheck,
} from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import PageHeader from "@/components/shared/PageHeader";
import KPICard from "@/components/shared/KPICard";
import DataTable from "@/components/shared/DataTable";
import { LoadingScreen, ErrorState } from "@/components/shared/Loaders";
import { StatusBadge, formatDate, formatMoney, VEHICLE_TYPES, VEHICLE_ICONS } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { uploadVerificationDocument } from "@/lib/documents";
import FleetDriverTruckCards from "@/components/FleetDriverTruckCards";

const NAVY = "#1e2f5e";

function Modal({ open, onClose, title, children }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div className="relative bg-card border border-border rounded-2xl card-shadow-lg p-5 w-full max-w-md animate-rise">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold">{title}</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-full hover:bg-muted flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function VehicleBadge({ status }) {
  const map = {
    active: "bg-emerald-50 text-emerald-700 border-emerald-200",
    invited: "bg-blue-50 text-blue-700 border-blue-200",
    inactive: "bg-muted text-muted-foreground border-border",
    in_maintenance: "bg-amber-50 text-amber-700 border-amber-200",
    retired: "bg-muted text-muted-foreground border-border",
  };
  return <span className={cn("text-xs font-semibold px-2 py-1 rounded-full border capitalize whitespace-nowrap", map[status] || map.active)}>{(status || "active").replace("_", " ")}</span>;
}

function dayKey(d) { return d.toISOString().slice(0, 10); }

export default function BusinessDashboard() {
  const { user } = useAuth();
  const [business, setBusiness] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [showAddDriver, setShowAddDriver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [vForm, setVForm] = useState({ vehicle_type: "Pickup", plate_number: "", model: "", capacity_kg: "" });
  const [vehiclePhotoPath, setVehiclePhotoPath] = useState("");
  const [registrationDocPath, setRegistrationDocPath] = useState("");
  const [uploadingVehiclePhoto, setUploadingVehiclePhoto] = useState(false);
  const [uploadingRegistrationDoc, setUploadingRegistrationDoc] = useState(false);
  const [dForm, setDForm] = useState({ full_name: "", phone: "", invite_email: "", vehicle_type: "Pickup", location_area: "" });

  const loadAll = async (bizId) => {
    const [{ data: d, error: dErr }, { data: v, error: vErr }] = await Promise.all([
      supabase.from("fleet_driver_roster").select("*").eq("business_id", bizId).order("created_at", { ascending: false }).limit(200),
      supabase.from("fleet_vehicles").select("*").eq("business_id", bizId).order("created_at", { ascending: false }).limit(200),
    ]);
    if (dErr) throw dErr;
    if (vErr) throw vErr;
    setDrivers(d || []);
    setVehicles(v || []);
    const { data: j, error: jErr } = await supabase.rpc("fleet_business_jobs", { p_business_id: bizId });
    if (jErr) throw jErr;
    setJobs(j || []);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data: biz, error: bizErr } = await supabase
          .from("businesses")
          .select("*")
          .eq("owner_id", user.id)
          .order("created_at", { ascending: false })
          .limit(1);
        if (bizErr) throw bizErr;
        if (!active) return;
        const b = biz?.[0] || null;
        setBusiness(b);
        if (b) await loadAll(b.id);
      } catch {
        setError(true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (loading || !window.location.hash) return undefined;
    const anchor = decodeURIComponent(window.location.hash.slice(1));
    const timer = window.setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const activeJobs = jobs.filter((j) => ["confirmed", "en_route_pickup", "collected", "in_transit", "delivered"].includes(j.status)).length;
  const activeVehicles = vehicles.filter((v) => v.status === "active").length;
  const maintenanceVehicles = vehicles.filter((v) => v.status === "in_maintenance").length;
  const retiredVehicles = vehicles.filter((v) => v.status === "retired").length;
  const pendingDriverInvites = drivers.filter((d) => d.status === "invited").length;
  const availableVehicles = vehicles.filter((v) => v.status === "active" && !v.assigned_driver_id).length;
  const assignedVehicles = vehicles.filter((v) => Boolean(v.assigned_driver_id));
  const utilization = vehicles.length ? Math.round((activeVehicles / vehicles.length) * 100) : 0;

  const maintenanceSoon = vehicles.filter((v) => {
    if (v.status !== "in_maintenance" && v.next_maintenance_date) {
      return (new Date(v.next_maintenance_date).getTime() - Date.now()) < 14 * 86400000;
    }
    return v.status === "in_maintenance";
  });

  const series = useMemo(() => {
    const days = [];
    for (let i = 29; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push(d); }
    const byDay = {};
    jobs.forEach((j) => { const k = j.created_at ? dayKey(new Date(j.created_at)) : null; if (k) byDay[k] = (byDay[k] || 0) + 1; });
    return days.map((d) => ({ date: dayKey(d).slice(5), deliveries: byDay[dayKey(d)] || 0 }));
  }, [jobs]);

  const addVehicle = async (e) => {
    e.preventDefault();
    if (!vForm.plate_number || !vehiclePhotoPath || !registrationDocPath) {
      toast({ title: "Vehicle photo and registration image are required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const { data: created, error } = await supabase
        .from("fleet_vehicles")
        .insert({
          business_id: business.id,
          vehicle_type: vForm.vehicle_type,
          plate_number: vForm.plate_number,
          model: vForm.model || undefined,
          capacity_kg: Number(vForm.capacity_kg) || undefined,
          photo_path: vehiclePhotoPath,
          registration_doc_path: registrationDocPath,
          status: "active",
        })
        .select()
        .single();
      if (error) throw error;
      setVehicles((p) => [created, ...p]);
      setShowAddVehicle(false);
      setVForm({ vehicle_type: "Pickup", plate_number: "", model: "", capacity_kg: "" });
      setVehiclePhotoPath(""); setRegistrationDocPath("");
      toast({ title: "Vehicle added to fleet" });
    } catch (err) {
      toast({ title: "Could not add vehicle", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const addDriver = async (e) => {
    e.preventDefault();
    if (!dForm.full_name || !dForm.invite_email) return;
    setSaving(true);
    try {
      const { data: created, error } = await supabase
        .from("fleet_driver_roster")
        .insert({
          business_id: business.id,
          owner_id: user.id,
          full_name: dForm.full_name,
          phone: dForm.phone || undefined,
          invite_email: dForm.invite_email.trim().toLowerCase(),
          vehicle_type: dForm.vehicle_type,
          location_area: dForm.location_area || undefined,
          status: "invited",
        })
        .select()
        .single();
      if (error) throw error;
      setDrivers((p) => [created, ...p]);
      setShowAddDriver(false);
      setDForm({ full_name: "", phone: "", invite_email: "", vehicle_type: "Pickup", location_area: "" });
      const { data: inviteResult, error: inviteError } = await supabase.functions.invoke("fleet-driver-invite", { body: { business_id: business.id, roster_id: created.id } });
      if (inviteError || inviteResult?.error) {
        toast({ title: "Driver added, but invitation email was not sent", description: inviteError?.message || inviteResult.error, variant: "destructive" });
        return;
      }
      toast({ title: inviteResult?.email_sent ? "Driver invitation email sent" : "Driver added to fleet", description: inviteResult?.message || "The driver can now link their MoveZW account." });
    } catch (err) {
      toast({ title: "Could not add driver", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const assignDriver = async (vehicle, rosterDriverId) => {
    const drv = drivers.find((d) => d.id === rosterDriverId);
    try {
      const { data: updated, error } = await supabase
        .from("fleet_vehicles")
        .update({
          assigned_driver_id: rosterDriverId || null,
          assigned_driver_name: drv?.full_name || null,
        })
        .eq("id", vehicle.id)
        .select()
        .single();
      if (error) throw error;
      setVehicles((p) => p.map((v) => (v.id === vehicle.id ? updated : v)));
      toast({ title: drv ? `Assigned ${drv.full_name}` : "Driver unassigned" });
    } catch {
      toast({ title: "Could not assign driver", variant: "destructive" });
    }
  };

  const toggleMaintenance = async (vehicle) => {
    const next = vehicle.status === "in_maintenance" ? "active" : "in_maintenance";
    try {
      const { data: updated, error } = await supabase
        .from("fleet_vehicles")
        .update({
          status: next,
          last_maintenance_date: next === "in_maintenance" ? new Date().toISOString() : vehicle.last_maintenance_date,
        })
        .eq("id", vehicle.id)
        .select()
        .single();
      if (error) throw error;
      setVehicles((p) => p.map((v) => (v.id === vehicle.id ? updated : v)));
      toast({ title: next === "in_maintenance" ? "Marked for maintenance" : "Back in service" });
    } catch {
      toast({ title: "Could not update vehicle", variant: "destructive" });
    }
  };

  if (loading) {
    return (
      <div className="p-4 sm:p-6 max-w-6xl mx-auto">
        <PageHeader title="Fleet Dashboard" subtitle="Loading your fleet…" icon={Building2} />
        <LoadingScreen label="Loading fleet data…" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-4 sm:p-6 max-w-6xl mx-auto">
        <ErrorState message="We couldn't load your fleet data. Please try again." onRetry={() => window.location.reload()} />
      </div>
    );
  }
  if (!business) {
    return (
      <div className="p-4 sm:p-6 max-w-6xl mx-auto">
        <div className="bg-card rounded-2xl border border-border p-8 text-center card-shadow animate-fade-in">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto mb-4">
            <Building2 className="w-8 h-8" />
          </div>
          <h2 className="text-lg font-semibold">No Fleet Management account yet</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-5 max-w-sm mx-auto">Register your company to manage drivers, vehicles, and deliveries from one dashboard.</p>
          <Link to="/business/onboarding"><Button className="h-11 px-6">Register your fleet</Button></Link>
        </div>
      </div>
    );
  }

  const vehicleColumns = [
    { key: "photo_path", header: "Photo", render: (v) => v.photo_path ? <img src={supabase.storage.from("documents").getPublicUrl(v.photo_path).data.publicUrl} alt={`${v.plate_number} vehicle`} className="h-12 w-16 rounded-lg border border-slate-200 object-cover" /> : <span className="text-xs text-slate-400">No photo</span> },
    { key: "plate_number", header: "Plate", sortable: true, render: (v) => <span className="font-semibold">{v.plate_number}</span> },
    {
      key: "vehicle_type", header: "Vehicle", sortable: true,
      render: (v) => <span className="inline-flex items-center gap-1.5"><span>{VEHICLE_ICONS[v.vehicle_type]}</span>{v.vehicle_type}</span>,
    },
    { key: "model", header: "Model", render: (v) => v.model || "—" },
    { key: "capacity_kg", header: "Capacity", sortable: true, render: (v) => v.capacity_kg ? `${v.capacity_kg} kg` : "—" },
    {
      key: "assigned_driver_name", header: "Driver",
      render: (v) => (
        <select
          value={v.assigned_driver_id || ""}
          onChange={(e) => assignDriver(v, e.target.value)}
          className="h-8 rounded-lg border border-input bg-transparent px-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-w-[140px]"
        >
          <option value="">Unassigned</option>
          {drivers.filter((d) => d.status === "active" && d.linked_user_id).map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
        </select>
      ),
    },
    { key: "status", header: "Status", render: (v) => <VehicleBadge status={v.status} /> },
    {
      key: "actions", header: "",
      render: (v) => (
        <button onClick={() => toggleMaintenance(v)} className="text-xs font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-lg hover:bg-muted">
          {v.status === "in_maintenance" ? "Reinstate" : "Service"}
        </button>
      ),
    },
  ];

  const driverColumns = [
    { key: "full_name", header: "Name", sortable: true, render: (d) => <span className="font-medium">{d.full_name}</span> },
    { key: "phone", header: "Phone", render: (d) => d.phone || "—" },
    { key: "vehicle_type", header: "Vehicle", render: (d) => <span className="inline-flex items-center gap-1"><span>{VEHICLE_ICONS[d.vehicle_type]}</span>{d.vehicle_type}</span> },
    { key: "invite_email", header: "Invite email", render: (d) => d.invite_email || "—" },
    { key: "status", header: "Roster status", render: (d) => <VehicleBadge status={d.status} /> },
    { key: "linked_user_id", header: "MoveZW account", render: (d) => d.linked_user_id ? "Linked" : "Awaiting sign-up" },
  ];

  const deliveryColumns = [
    { key: "cargo_type", header: "Job", render: (j) => (
      <div className="min-w-0"><p className="font-medium truncate">{j.cargo_type} · {j.pickup_location} → {j.destination}</p><p className="text-xs text-muted-foreground">{j.customer_name || "Customer"}</p></div>
    ) },
    { key: "status", header: "Status", render: (j) => <StatusBadge status={j.status} /> },
    { key: "accepted_price", header: "Amount", sortable: true, render: (j) => <span className="font-semibold text-primary">{formatMoney(j.accepted_price || j.budget)}</span> },
    { key: "created_at", header: "Date", sortable: true, render: (j) => <span className="text-xs text-muted-foreground">{formatDate(j.created_at)}</span> },
  ];

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-7">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[#2363d8]">{business.company_name}</p>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#14264f] sm:text-3xl">Fleet overview</h1>
          <p className="mt-1 text-sm text-slate-500">Good to see you, {user?.full_name || business.owner_name || "Fleet Manager"}. Here’s what’s happening across your fleet.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/business/jobs"><Button size="sm" className="h-10 rounded-xl bg-[#155eef] px-4 hover:bg-[#124fc9]">Find available jobs</Button></Link>
          <Link to="/business/tracking"><Button size="sm" variant="outline" className="h-10 rounded-xl border-slate-200 bg-white px-4 text-[#14264f]"><MapPin className="mr-1.5 h-4 w-4"/>Live tracking</Button></Link>
        </div>
      </div>

      <section id="fleet-earnings" className="scroll-mt-20 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KPICard icon={Truck} label="Active vehicles" value={activeVehicles} tone="primary" sub="Currently in service" />
        <KPICard icon={CheckCircle2} label="Available trucks" value={availableVehicles} tone="emerald" sub="Ready for assignment" />
        <KPICard icon={Package} label="Jobs in progress" value={activeJobs} tone="primary" sub="Current fleet deliveries" />
        <KPICard icon={Users} label="Fleet drivers" value={drivers.length} tone="accent" sub="Registered on your roster" />
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(290px,0.85fr)]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-3"><div><h2 className="font-bold text-[#1e2f5e]">Recent Jobs</h2><p className="mt-1 text-xs text-slate-500">Most recent deliveries assigned to your fleet.</p></div><Link to="/business/jobs" className="text-xs font-bold text-[#2363d8] hover:underline">View all</Link></div>
          {jobs.length ? <div className="overflow-x-auto"><table className="w-full min-w-[540px] text-left text-xs">
            <thead><tr className="border-b border-slate-100 text-slate-500"><th className="pb-3 pr-3 font-semibold">Job / Customer</th><th className="pb-3 pr-3 font-semibold">Route</th><th className="pb-3 pr-3 font-semibold">Status</th><th className="pb-3 text-right font-semibold">Date</th></tr></thead>
            <tbody>{jobs.slice(0,5).map((job) => <tr key={job.id} className="border-b border-slate-50 last:border-0">
              <td className="py-3 pr-3"><p className="max-w-[150px] truncate font-semibold text-[#1e2f5e]">{job.cargo_type || "Transport"}</p><p className="mt-0.5 text-[10px] text-slate-500">{job.customer_name || "Customer"}</p></td>
              <td className="py-3 pr-3"><span className="block max-w-[190px] truncate text-slate-700">{job.pickup_location} → {job.destination}</span></td><td className="py-3 pr-3"><StatusBadge status={job.status} /></td><td className="py-3 text-right text-slate-500">{formatDate(job.created_at)}</td>
            </tr>)}</tbody>
          </table></div> : <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">No fleet jobs have been assigned yet.</div>}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-3"><div><h2 className="font-bold text-[#14264f]">Needs attention</h2><p className="mt-1 text-xs text-slate-500">A short list of items to keep your fleet moving.</p></div></div>
          <div className="space-y-3">
            {pendingDriverInvites > 0 && <Link to="/business/drivers" className="flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/70 p-3 transition hover:border-blue-200 hover:bg-blue-50">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#155eef]"><Users className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#14264f]">{pendingDriverInvites} pending driver {pendingDriverInvites === 1 ? "invitation" : "invitations"}</span><span className="mt-0.5 block text-xs text-slate-500">Review your driver roster and invitation status.</span></span>
              <span className="text-lg text-[#155eef]">›</span>
            </Link>}
            {maintenanceSoon.length > 0 && <Link to="/business/expenses" className="flex items-center gap-3 rounded-xl border border-amber-100 bg-amber-50/70 p-3 transition hover:border-amber-200 hover:bg-amber-50">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-amber-600"><Wrench className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#14264f]">{maintenanceSoon.length} vehicle {maintenanceSoon.length === 1 ? "needs" : "items need"} maintenance attention</span><span className="mt-0.5 block text-xs text-slate-500">Check upcoming or active service work.</span></span>
              <span className="text-lg text-amber-600">›</span>
            </Link>}
            {pendingDriverInvites === 0 && maintenanceSoon.length === 0 && <div className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800"><span className="font-semibold">You’re all caught up.</span><p className="mt-1 text-xs text-emerald-700">There are no pending invitations or maintenance reminders.</p></div>}
            <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs"><span className="text-slate-500">Drivers on your roster</span><Link to="/business/drivers" className="font-semibold text-[#155eef] hover:underline">Manage drivers →</Link></div>
          </div>
        </div>
      </section>

      <section id="fleet-reports" className="scroll-mt-20 grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(280px,0.75fr)]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2"><Activity className="h-5 w-5 text-[#2363d8]" /><div><h2 className="font-bold text-[#1e2f5e]">Fleet Job Activity</h2><p className="text-xs text-slate-500">Job records created during the last 30 days.</p></div></div>
          <div className="h-[230px] w-full"><ResponsiveContainer width="100%" height="100%"><AreaChart data={series} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
            <defs><linearGradient id="gFleet" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={NAVY} stopOpacity={0.32} /><stop offset="100%" stopColor={NAVY} stopOpacity={0.02} /></linearGradient></defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" interval={4} /><YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
            <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid hsl(var(--border))", fontSize: 12 }} /><Area type="monotone" dataKey="deliveries" name="Jobs created" stroke={NAVY} strokeWidth={2.5} fill="url(#gFleet)" />
          </AreaChart></ResponsiveContainer></div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-[#1e2f5e]">Vehicle status</h2><p className="mt-1 text-xs text-slate-500">How your registered vehicles are currently classified.</p>
          <div className="mt-5 flex items-center gap-5"><div className="relative h-32 w-32 shrink-0 rounded-full" style={{ background: vehicles.length ? `conic-gradient(#2363d8 0 ${(activeVehicles/vehicles.length)*100}%, #ff922b ${(activeVehicles/vehicles.length)*100}% ${((activeVehicles+maintenanceVehicles)/vehicles.length)*100}%, #94a3b8 ${((activeVehicles+maintenanceVehicles)/vehicles.length)*100}% 100%)` : "#e2e8f0" }}>
            <div className="absolute inset-3 flex flex-col items-center justify-center rounded-full bg-white"><span className="text-2xl font-extrabold text-[#1e2f5e]">{utilization}%</span><span className="text-[10px] text-slate-500">In service</span></div></div>
            <div className="min-w-0 flex-1 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 rounded-full bg-[#2363d8]" />Active</span><b className="text-[#1e2f5e]">{activeVehicles}</b></div>
              <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 rounded-full bg-[#ff922b]" />Maintenance</span><b className="text-[#1e2f5e]">{maintenanceVehicles}</b></div>
              <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 rounded-full bg-slate-400" />Retired</span><b className="text-[#1e2f5e]">{retiredVehicles}</b></div>
            </div>
          </div>
          <Link to="/business/expenses" className="mt-5 inline-flex text-xs font-bold text-[#2363d8] hover:underline">View maintenance records →</Link>
        </div>
      </section>

      {/* Maintenance reminders */}
      {maintenanceSoon.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 animate-fade-in">
          <div className="flex items-center gap-2 mb-3">
            <Wrench className="w-5 h-5 text-amber-600" />
            <h2 className="text-base font-semibold text-amber-900">Maintenance reminders</h2>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {maintenanceSoon.map((v) => (
              <div key={v.id} className="bg-white rounded-xl border border-amber-200 p-3 flex items-center gap-3">
                <span className="text-xl">{VEHICLE_ICONS[v.vehicle_type]}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate">{v.plate_number}</p>
                  <p className="text-xs text-muted-foreground">
                    {v.status === "in_maintenance" ? "Currently in service" : v.next_maintenance_date ? `Service due ${formatDate(v.next_maintenance_date)}` : ""}
                  </p>
                </div>
                <button onClick={() => toggleMaintenance(v)} className="text-xs font-semibold text-amber-700 hover:underline">
                  {v.status === "in_maintenance" ? "Reinstate" : "Mark serviced"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Vehicles */}
      <div id="fleet-vehicles" className="scroll-mt-20 space-y-3">
        <div className="flex items-center justify-between">
          <div><h2 className="text-base font-semibold text-[#1e2f5e]">Fleet vehicles</h2><p className="mt-1 text-xs text-slate-500">All registered vehicles, including trucks that are waiting for a driver.</p></div>
          <Button size="sm" onClick={() => setShowAddVehicle(true)}><Plus className="w-4 h-4" /> Add vehicle</Button>
        </div>
        <DataTable
          columns={vehicleColumns}
          data={vehicles}
          loading={false}
          searchKeys={["plate_number", "model", "vehicle_type", "assigned_driver_name"]}
          emptyTitle="No vehicles yet"
          emptySubtitle="Add your first vehicle to start managing your fleet."
          emptyIcon={Truck}
        />
      </div>

      {/* Driver & truck assignment: only vehicles with a driver already assigned */}
      <section id="fleet-assignments" className="scroll-mt-20 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1e2f5e]">Driver & Truck Assignment</h2>
            <p className="mt-1 text-xs text-slate-500">Only drivers currently assigned to a registered truck are shown here.</p>
          </div>
          <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-[#2363d8]">{assignedVehicles.length} assigned</span>
        </div>
        <FleetDriverTruckCards businessId={business.id} drivers={drivers} vehicles={vehicles} />
      </section>

      {/* Drivers */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Fleet driver roster</h2>
          <Button size="sm" variant="outline" asChild><Link to="/business/drivers"><Plus className="w-4 h-4" /> Register New Driver</Link></Button>
        </div>
        <DataTable
          columns={driverColumns}
          data={drivers}
          loading={false}
          searchKeys={["full_name", "phone", "invite_email", "vehicle_type", "location_area"]}
          emptyTitle="No drivers in your fleet"
          emptySubtitle="Invite drivers by WhatsApp, email or a fleet-specific registration link."
          emptyIcon={Users}
        />
      </div>

      {/* Recent deliveries */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent deliveries</h2>
        </div>
        <DataTable
          columns={deliveryColumns}
          data={jobs}
          loading={false}
          searchKeys={["cargo_type", "pickup_location", "destination", "customer_name"]}
          emptyTitle="No deliveries yet"
          emptySubtitle="Deliveries completed by your drivers will appear here."
          emptyIcon={Package}
        />
      </div>

      {/* Add vehicle modal */}
      <Modal open={showAddVehicle} onClose={() => setShowAddVehicle(false)} title="Add vehicle">
        <form onSubmit={addVehicle} className="space-y-3">
          <div className="space-y-2">
            <Label>Vehicle type</Label>
            <select value={vForm.vehicle_type} onChange={(e) => setVForm((f) => ({ ...f, vehicle_type: e.target.value }))} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
              {VEHICLE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </div>
          <div className="space-y-2"><Label>Plate number</Label><Input required value={vForm.plate_number} onChange={(e) => setVForm((f) => ({ ...f, plate_number: e.target.value }))} placeholder="ABCD 123" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2"><Label>Model</Label><Input value={vForm.model} onChange={(e) => setVForm((f) => ({ ...f, model: e.target.value }))} placeholder="Isuzu NPR" /></div>
            <div className="space-y-2"><Label>Capacity (kg)</Label><Input type="number" value={vForm.capacity_kg} onChange={(e) => setVForm((f) => ({ ...f, capacity_kg: e.target.value }))} placeholder="1500" /></div>
          </div>
          <div className="space-y-2">
            <Label>Vehicle photograph <span className="text-red-600">*</span></Label>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 p-3 hover:border-[#2363d8]">
              {vehiclePhotoPath ? <img src={supabase.storage.from("documents").getPublicUrl(vehiclePhotoPath).data.publicUrl} alt="Vehicle preview" className="h-16 w-24 rounded-lg object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Truck className="h-5 w-5" /></span>}
              <span className="min-w-0 flex-1 text-xs text-slate-600">{uploadingVehiclePhoto ? "Uploading vehicle photo…" : vehiclePhotoPath ? "Vehicle photo uploaded — choose to replace" : "Upload a clear photograph of the vehicle"}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploadingVehiclePhoto} onChange={async (e) => {
                const file = e.target.files?.[0]; if (!file) return;
                if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) { toast({ title: "Choose a JPG, PNG or WebP image under 5 MB", variant: "destructive" }); return; }
                setUploadingVehiclePhoto(true);
                try { const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"; const path = `${user.id}/fleet-vehicles/${business.id}/${crypto.randomUUID()}.${ext}`; const { error: uploadError } = await supabase.storage.from("documents").upload(path, file, { contentType: file.type, upsert: false }); if (uploadError) throw uploadError; setVehiclePhotoPath(path); }
                catch (err) { toast({ title: "Vehicle photo upload failed", description: err.message, variant: "destructive" }); }
                finally { setUploadingVehiclePhoto(false); e.target.value = ""; }
              }} />
            </label>
          </div>
          <div className="space-y-2">
            <Label>Vehicle registration image <span className="text-red-600">*</span></Label>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 p-3 hover:border-[#2363d8]">
              <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><ShieldCheck className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1 text-xs text-slate-600">{uploadingRegistrationDoc ? "Uploading private registration image…" : registrationDocPath ? "Registration image uploaded — choose to replace" : "Upload a clear image of the vehicle registration certificate"}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploadingRegistrationDoc} onChange={async (e) => {
                const file = e.target.files?.[0]; if (!file) return;
                if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) { toast({ title: "Choose a JPG, PNG or WebP image under 5 MB", variant: "destructive" }); return; }
                setUploadingRegistrationDoc(true);
                try { const path = await uploadVerificationDocument(file); setRegistrationDocPath(path); }
                catch (err) { toast({ title: "Registration image upload failed", description: err.message, variant: "destructive" }); }
                finally { setUploadingRegistrationDoc(false); e.target.value = ""; }
              }} />
            </label>
            <p className="text-[11px] text-slate-500">The registration image is stored privately and can only be accessed by its uploader and authorised MoveZW administrators.</p>
          </div>
          <Button type="submit" className="w-full" disabled={saving || uploadingVehiclePhoto || uploadingRegistrationDoc || !vehiclePhotoPath || !registrationDocPath}>{saving ? "Saving…" : "Add to fleet"}</Button>
        </form>
      </Modal>

      {/* Add driver modal */}
      <Modal open={showAddDriver} onClose={() => setShowAddDriver(false)} title="Add driver">
        <form onSubmit={addDriver} className="space-y-3">
          <div className="space-y-2"><Label>Full name</Label><Input required value={dForm.full_name} onChange={(e) => setDForm((f) => ({ ...f, full_name: e.target.value }))} placeholder="Tendai Moyo" /></div>
          <div className="space-y-2"><Label>Driver email</Label><Input required type="email" value={dForm.invite_email} onChange={(e) => setDForm((f) => ({ ...f, invite_email: e.target.value }))} placeholder="driver@example.com" /><p className="text-xs text-muted-foreground">The driver is linked only after signing up with this email and being approved as a driver.</p></div>
          <div className="space-y-2"><Label>Phone</Label><Input value={dForm.phone} onChange={(e) => setDForm((f) => ({ ...f, phone: e.target.value }))} placeholder="0772 123 456" /></div>
          <div className="space-y-2">
            <Label>Vehicle type</Label>
            <select value={dForm.vehicle_type} onChange={(e) => setDForm((f) => ({ ...f, vehicle_type: e.target.value }))} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
              {VEHICLE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </div>
          <div className="space-y-2"><Label>Operating area</Label><Input value={dForm.location_area} onChange={(e) => setDForm((f) => ({ ...f, location_area: e.target.value }))} placeholder="Harare" /></div>
          <Button type="submit" className="w-full" disabled={saving}>{saving ? "Saving…" : "Add to roster"}</Button>
        </form>
      </Modal>
    </div>
  );
}