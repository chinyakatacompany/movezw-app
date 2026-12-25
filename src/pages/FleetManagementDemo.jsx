import React, { useMemo, useState } from "react";
import {
  ArrowLeft, Building2, CheckCircle2, CircleAlert, Gauge, Plus,
  Truck, Users, Wrench, X, MapPin, CalendarClock,
} from "lucide-react";
import { Link } from "react-router-dom";

const initialVehicles = [
  { id: 1, plate: "AEX 4821", type: "3 Ton Truck", model: "Hino 300", capacity: "3,000 kg", driver: "Tawanda Moyo", status: "Active", service: "Due in 12 days" },
  { id: 2, plate: "AEX 7290", type: "5 Ton Truck", model: "Isuzu NPR", capacity: "5,000 kg", driver: "Rudo Ncube", status: "Active", service: "Due in 35 days" },
  { id: 3, plate: "AFB 1102", type: "1 Ton Truck", model: "Toyota Dyna", capacity: "1,000 kg", driver: "Unassigned", status: "Maintenance", service: "In workshop" },
];

const sampleDrivers = [
  { name: "Tawanda Moyo", phone: "0772 100 201", vehicle: "AEX 4821", status: "Available" },
  { name: "Rudo Ncube", phone: "0773 220 410", vehicle: "AEX 7290", status: "On delivery" },
  { name: "Farai Dube", phone: "0712 456 780", vehicle: "Unassigned", status: "Offline" },
];

const sampleJobs = [
  { ref: "MZ-2048", route: "Harare → Mutare", cargo: "Building materials", driver: "Rudo Ncube", status: "In transit", amount: "$185" },
  { ref: "MZ-2045", route: "Chitungwiza → Harare", cargo: "Retail stock", driver: "Tawanda Moyo", status: "Completed", amount: "$62" },
  { ref: "MZ-2041", route: "Harare → Marondera", cargo: "Farm produce", driver: "Pending assignment", status: "Awaiting driver", amount: "$95" },
];

const badgeClass = (status) => {
  if (["Active", "Available", "Completed"].includes(status)) return "bg-emerald-50 text-emerald-700";
  if (["Maintenance", "Awaiting driver", "Offline"].includes(status)) return "bg-amber-50 text-amber-700";
  return "bg-blue-50 text-blue-700";
};

function Metric({ label, value, detail, icon: Icon }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">{label}</p>
        <span className="rounded-xl bg-blue-50 p-2 text-blue-800"><Icon size={18} /></span>
      </div>
      <p className="mt-3 text-2xl font-bold text-slate-900">{value}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </div>
  );
}

export default function FleetManagementDemo() {
  const [vehicles, setVehicles] = useState(initialVehicles);
  const [jobs, setJobs] = useState(sampleJobs);
  const [activeView, setActiveView] = useState("fleet");
  const [fleetCommission, setFleetCommission] = useState("8");
  const [commissionSaved, setCommissionSaved] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ plate: "", type: "Pickup", model: "", capacity: "" });
  const activeCount = vehicles.filter((v) => v.status === "Active").length;
  const maintenanceCount = vehicles.filter((v) => v.status === "Maintenance").length;
  const utilization = vehicles.length ? Math.round((activeCount / vehicles.length) * 100) : 0;
  const nextMaintenance = useMemo(() => vehicles.filter((v) => v.status === "Maintenance" || v.service.includes("12 days")).length, [vehicles]);

  const assignJob = (ref, driver) => setJobs((current) => current.map((job) => job.ref === ref ? { ...job, driver, status: driver === "Pending assignment" ? "Awaiting driver" : "Assigned" } : job));

  const addVehicle = (event) => {
    event.preventDefault();
    if (!form.plate.trim()) return;
    setVehicles((current) => [...current, {
      id: Date.now(),
      plate: form.plate.trim().toUpperCase(),
      type: form.type,
      model: form.model.trim() || "Not specified",
      capacity: form.capacity.trim() || "Not specified",
      driver: "Unassigned",
      status: "Active",
      service: "Not scheduled",
    }]);
    setForm({ plate: "", type: "Pickup", model: "", capacity: "" });
    setShowForm(false);
  };

  const toggleVehicle = (id) => setVehicles((current) => current.map((v) => v.id === id
    ? { ...v, status: v.status === "Maintenance" ? "Active" : "Maintenance", service: v.status === "Maintenance" ? "Not scheduled" : "In workshop" }
    : v));

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            {!(import.meta.env.DEV && import.meta.env.VITE_FLEET_DEMO_ONLY === "true") && (
              <Link to="/" className="mb-3 inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-900"><ArrowLeft size={16} /> Back to MoveZW</Link>
            )}
            <div className="flex items-center gap-3">
              <div className="rounded-2xl bg-blue-950 p-3 text-white"><Building2 size={24} /></div>
              <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-800">MoveZW</p><h1 className="text-2xl font-bold sm:text-3xl">Fleet Management</h1><p className="text-sm text-slate-500">Moyo Logistics · Fleet operations overview</p></div>
            </div>
          </div>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">LOCAL DEMO · SAMPLE DATA ONLY</span>
        </div>

        <div className="mb-6 flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
          <CircleAlert size={18} className="mt-0.5 shrink-0" />
          <p>This is a local interface preview. It uses temporary browser state only: no Base44 or Supabase login, production data, or database writes. Refreshing the page resets the sample changes.</p>
        </div>

        <div className="mb-5 flex flex-wrap gap-2">{[["customer","Customer view"],["fleet","Fleet manager view"],["admin","Admin controls"]].map(([key,label]) => <button key={key} onClick={() => setActiveView(key)} className={`rounded-xl px-4 py-2 text-sm font-semibold ${activeView === key ? "bg-blue-950 text-white" : "border border-slate-200 bg-white text-slate-700"}`}>{label}</button>)}</div>
        {activeView === "customer" && <div className="mb-6 rounded-2xl border border-blue-200 bg-white p-5"><h2 className="font-semibold">Customer account + fleet access</h2><p className="mt-1 text-sm text-slate-600">A customer keeps their existing booking account. To manage a fleet, that person registers a separate Fleet Management account with its own email address for verification and official communication. Approval is handled separately by MoveZW administrators. This demo only previews the two account experiences; it does not create accounts or grant roles.</p><button onClick={() => setActiveView("fleet")} className="mt-4 rounded-xl bg-blue-950 px-4 py-2 text-sm font-semibold text-white">Preview Fleet Manager view</button></div>}
        {activeView === "admin" && <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Admin · Fleet commission settings</h2><p className="mt-1 text-sm text-slate-500">Set the commission rate applied specifically to fleet-managed jobs. This is separate from independent-driver commission.</p><div className="mt-4 flex flex-wrap items-end gap-3"><label className="text-sm font-medium">Fleet commission (%)<input type="number" min="0" max="100" step="0.1" value={fleetCommission} onChange={(e) => { setFleetCommission(e.target.value); setCommissionSaved(false); }} className="mt-1 block h-11 w-40 rounded-lg border border-slate-300 px-3" /></label><button onClick={() => setCommissionSaved(true)} className="h-11 rounded-xl bg-blue-950 px-4 text-sm font-semibold text-white">Save demo setting</button>{commissionSaved && <span className="text-sm font-semibold text-emerald-700">Saved in local demo only</span>}</div><p className="mt-3 text-xs text-slate-500">Example: on a $185 job, {fleetCommission}% commission = ${(185 * (Number(fleetCommission) || 0) / 100).toFixed(2)}.</p></div>}
        {activeView === "fleet" && <>
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Total vehicles" value={vehicles.length} detail="Registered in this demo fleet" icon={Truck} />
          <Metric label="Active vehicles" value={activeCount} detail="Ready for assignments" icon={CheckCircle2} />
          <Metric label="Drivers" value="3" detail="Sample roster" icon={Users} />
          <Metric label="Fleet utilisation" value={`${utilization}%`} detail={`${maintenanceCount} vehicle(s) in maintenance`} icon={Gauge} />
        </section>

        <section className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
              <div><h2 className="font-semibold">Fleet vehicles</h2><p className="text-sm text-slate-500">Manage vehicle records and maintenance status</p></div>
              <button onClick={() => setShowForm(true)} className="inline-flex items-center gap-2 rounded-xl bg-blue-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-900"><Plus size={16} /> Add vehicle</button>
            </div>
            <div className="divide-y divide-slate-100">
              {vehicles.map((vehicle) => (
                <div key={vehicle.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="rounded-xl bg-slate-100 p-3 text-slate-700"><Truck size={21} /></div>
                    <div className="min-w-0"><p className="font-semibold">{vehicle.plate} <span className="font-normal text-slate-500">· {vehicle.type}</span></p><p className="text-sm text-slate-500">{vehicle.model} · {vehicle.capacity}</p><p className="mt-1 text-xs text-slate-500">Driver: {vehicle.driver} · {vehicle.service}</p></div>
                  </div>
                  <div className="flex items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badgeClass(vehicle.status)}`}>{vehicle.status}</span><button onClick={() => toggleVehicle(vehicle.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-50">{vehicle.status === "Maintenance" ? "Return to service" : "Set maintenance"}</button></div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between"><div><h2 className="font-semibold">Driver roster</h2><p className="text-sm text-slate-500">Sample fleet drivers</p></div><Users className="text-blue-800" size={20} /></div>
              <div className="space-y-4">{sampleDrivers.map((driver) => <div key={driver.name} className="flex items-center justify-between gap-3"><div><p className="text-sm font-semibold">{driver.name}</p><p className="text-xs text-slate-500">{driver.phone} · {driver.vehicle}</p></div><span className={`rounded-full px-2 py-1 text-xs font-semibold ${badgeClass(driver.status)}`}>{driver.status}</span></div>)}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between"><div><h2 className="font-semibold">Maintenance overview</h2><p className="text-sm text-slate-500">Upcoming attention</p></div><Wrench className="text-blue-800" size={20} /></div>
              <p className="text-3xl font-bold">{nextMaintenance}</p><p className="text-sm text-slate-500">vehicles need maintenance attention</p>
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800"><CalendarClock size={17} /> Check the service schedule before dispatch.</div>
            </div>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-5"><h2 className="font-semibold">Fleet jobs</h2><p className="text-sm text-slate-500">Illustrative dispatch activity</p></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Job</th><th className="px-5 py-3">Route</th><th className="px-5 py-3">Cargo</th><th className="px-5 py-3">Driver</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Value</th></tr></thead><tbody className="divide-y divide-slate-100">{jobs.map((job) => <tr key={job.ref}><td className="px-5 py-4 font-semibold">{job.ref}</td><td className="px-5 py-4"><span className="inline-flex items-center gap-1.5"><MapPin size={14} className="text-slate-400" />{job.route}</span></td><td className="px-5 py-4">{job.cargo}</td><td className="px-5 py-4">{job.status === "Completed" ? job.driver : <select aria-label={`Assign driver for ${job.ref}`} value={job.driver} onChange={(e) => assignJob(job.ref, e.target.value)} className="max-w-44 rounded-lg border border-slate-300 px-2 py-1.5"><option>Pending assignment</option>{sampleDrivers.map((d) => <option key={d.name}>{d.name}</option>)}</select>}</td><td className="px-5 py-4"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${badgeClass(job.status)}`}>{job.status}</span></td><td className="px-5 py-4 font-semibold">{job.amount}</td></tr>)}</tbody></table></div>
        </section>

        <section className="mt-6 grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold">Driver location tracking</h2><p className="text-sm text-slate-500">Sample last-reported locations · live GPS is not connected in this prototype</p><div className="mt-4 space-y-3">{[{name:"Tawanda Moyo",place:"Samora Machel Ave, Harare",updated:"Updated 2 min ago",state:"Online"},{name:"Rudo Ncube",place:"Mutare Road, Marondera",updated:"Updated 1 min ago",state:"On delivery"},{name:"Farai Dube",place:"Last seen: Mbare, Harare",updated:"Updated 48 min ago",state:"Offline"}].map((d)=><div key={d.name} className="rounded-xl bg-slate-50 p-3"><div className="flex items-center justify-between"><p className="font-semibold text-sm">{d.name}</p><span className="text-xs font-semibold text-blue-800">{d.state}</span></div><p className="mt-1 text-sm text-slate-600"><MapPin className="mr-1 inline" size={13}/>{d.place}</p><p className="text-xs text-slate-400">{d.updated}</p></div>)}</div></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold">Fleet commission & earnings</h2><p className="text-sm text-slate-500">Illustrative calculations using the admin fleet rate</p><div className="mt-4 grid grid-cols-2 gap-3"><div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Fleet job value</p><p className="mt-1 text-2xl font-bold">$342.00</p></div><div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Commission ({fleetCommission}%)</p><p className="mt-1 text-2xl font-bold">${(342*(Number(fleetCommission)||0)/100).toFixed(2)}</p></div></div><p className="mt-3 text-sm text-slate-600">Estimated fleet net: <strong>${(342-(342*(Number(fleetCommission)||0)/100)).toFixed(2)}</strong></p><p className="mt-1 text-xs text-slate-400">Final commission accounting must be calculated and enforced by the server when connected.</p></div>
        </section>
        </>}

        <p className="mt-5 text-center text-xs text-slate-400">MoveZW Fleet Management · Development preview · No live operations are connected</p>
      </div>

      {showForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowForm(false); }}>
        <form onSubmit={addVehicle} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
          <div className="mb-5 flex items-center justify-between"><div><h2 className="text-lg font-bold">Add a vehicle</h2><p className="text-sm text-slate-500">This change stays in this browser session.</p></div><button type="button" onClick={() => setShowForm(false)} className="rounded-lg p-2 hover:bg-slate-100"><X size={18} /></button></div>
          <div className="space-y-3">
            <label className="block text-sm font-medium">Registration number<input required value={form.plate} onChange={(e) => setForm((f) => ({ ...f, plate: e.target.value }))} placeholder="AFC 1234" className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
            <label className="block text-sm font-medium">Vehicle type<select value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3">{["Cargo Van", "Pickup", "1 Ton Truck", "3 Ton Truck", "5 Ton Truck", "10 Ton Truck", "20 Ton Truck", "Articulated Truck"].map((type) => <option key={type}>{type}</option>)}</select></label>
            <label className="block text-sm font-medium">Model<input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} placeholder="Hino 300" className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
            <label className="block text-sm font-medium">Capacity<input value={form.capacity} onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value }))} placeholder="3,000 kg" className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
          </div>
          <div className="mt-6 flex gap-3"><button type="button" onClick={() => setShowForm(false)} className="flex-1 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold">Cancel</button><button type="submit" className="flex-1 rounded-xl bg-blue-950 px-4 py-3 text-sm font-semibold text-white">Save vehicle</button></div>
        </form>
      </div>}
    </main>
  );
}
