import { useEffect, useMemo, useState } from "react";
import { Phone, Truck, UserRound, AlertCircle } from "lucide-react";
import { supabase } from "@/api/supabaseClient";

const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "D";

export default function FleetDriverTruckCards({ businessId, drivers = [], vehicles = [] }) {
  const [directory, setDirectory] = useState({});
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState(false);

  const assigned = useMemo(() => vehicles
    .filter((vehicle) => Boolean(vehicle.assigned_driver_id))
    .map((vehicle) => ({
      vehicle,
      driver: drivers.find((item) => item.id === vehicle.assigned_driver_id),
    }))
    .filter(({ driver }) => driver && driver.status === "active" && driver.linked_user_id),
  [drivers, vehicles]);

  useEffect(() => {
    let alive = true;
    const loadDirectory = async () => {
      if (!businessId || !assigned.length) {
        if (alive) { setDirectory({}); setLoading(false); setProfileError(false); }
        return;
      }
      setLoading(true);
      setProfileError(false);
      // Use the existing fleet-scoped directory RPC. It applies the database's
      // fleet access rules and returns the approved driver's profile photo/phone.
      const { data, error } = await supabase.rpc("fleet_business_driver_directory_v2", {
        p_business_id: businessId,
      });
      if (!alive) return;
      if (error) {
        console.error("Could not load verified driver profiles for truck assignments:", error);
        setProfileError(true);
        setDirectory({});
      } else {
        const next = {};
        (data || []).forEach((profile) => { next[profile.roster_id] = profile; });
        setDirectory(next);
      }
      setLoading(false);
    };
    void loadDirectory();
    return () => { alive = false; };
  }, [businessId, assigned]);

  const visible = assigned.filter(({ driver }) =>
    directory[driver.id]?.verification_status === "approved"
  );

  return (
    <div className="space-y-3">
      {profileError && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          Driver verification details could not be loaded. Assignments are hidden until they can be verified.
        </div>
      )}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Loading verified driver profiles…</div>
      ) : visible.length ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visible.map(({ driver, vehicle }) => {
            const profile = directory[driver.id];
            const name = profile.full_name || driver.full_name || "Fleet driver";
            const phone = profile.phone || driver.phone;
            return (
              <article key={vehicle.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-4 p-4">
                  <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                    {profile.profile_picture_url ? (
                      <img src={profile.profile_picture_url} alt={`${name} profile`} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[#1e2f5e]">
                        <UserRound className="h-8 w-8" />
                        <span className="text-xs font-bold">{initials(name)}</span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#2363d8]">Assigned driver</p>
                    <h3 className="mt-1 break-words text-base font-bold leading-tight text-[#1e2f5e]">{name}</h3>
                    {phone ? (
                      <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2363d8] hover:underline">
                        <Phone className="h-4 w-4" />{phone}
                      </a>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">Phone number not provided</p>
                    )}
                  </div>
                </div>
                <div className="border-t border-slate-100 bg-slate-50/80 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <Truck className="h-4 w-4 text-[#2363d8]" /> Assigned truck
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase text-slate-500">Make / model</p>
                      <p className="mt-1 break-words text-sm font-semibold text-[#1e2f5e]">{vehicle.model || vehicle.vehicle_type || "Truck"}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase text-slate-500">Registration</p>
                      <p className="mt-1 break-words text-sm font-extrabold tracking-wide text-[#1e2f5e]">{vehicle.plate_number || "Not recorded"}</p>
                    </div>
                  </div>
                  {vehicle.capacity_kg ? <p className="mt-2 text-xs text-slate-500">Capacity: {Number(vehicle.capacity_kg).toLocaleString()} kg</p> : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
          <Truck className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm font-semibold text-[#1e2f5e]">No approved driver-truck assignments yet</p>
          <p className="mt-1 text-xs text-slate-500">Only approved, linked drivers with a truck assigned to them appear here.</p>
        </div>
      )}
    </div>
  );
}
