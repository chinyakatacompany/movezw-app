import React, { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Loader2, Navigation, Radio } from "lucide-react";
import { geocodeAddress } from "@/lib/geo";
import { nextJobStep, STATUS_LABELS, timeAgo } from "@/lib/movezw";

const RouteMap = React.lazy(() => import("@/components/RouteMap"));
const TrackingMap = React.lazy(() => import("@/components/TrackingMap"));

export default function AdminJobTracker({ job, busy = false, onAdvance, onClose }) {
  const [resolved, setResolved] = useState({ pickup: null, destination: null });

  useEffect(() => {
    let active = true;
    setResolved({ pickup: null, destination: null });
    const resolveMissing = async () => {
      const [pickup, destination] = await Promise.all([
        job.pickup_lat == null && job.pickup_location ? geocodeAddress(job.pickup_location) : null,
        job.destination_lat == null && job.destination ? geocodeAddress(job.destination) : null,
      ]);
      if (active) setResolved({ pickup, destination });
    };
    void resolveMissing();
    return () => { active = false; };
  }, [job.id, job.pickup_lat, job.pickup_location, job.destination_lat, job.destination]);

  const pickup = {
    lat: job.pickup_lat ?? resolved.pickup?.lat,
    lng: job.pickup_lng ?? resolved.pickup?.lng,
  };
  const destination = {
    lat: job.destination_lat ?? resolved.destination?.lat,
    lng: job.destination_lng ?? resolved.destination?.lng,
  };
  const trackingTarget = ["confirmed", "en_route_pickup"].includes(job.status)
    ? { ...pickup, label: "Pickup" }
    : { ...destination, label: "Destination" };
  const hasDriverLocation = job.driver_lat != null && job.driver_lng != null;
  const hasTrackingTarget = trackingTarget.lat != null && trackingTarget.lng != null;
  const hasFullRoute = pickup.lat != null && pickup.lng != null && destination.lat != null && destination.lng != null;
  const showLiveMap = hasDriverLocation && job.status !== "delivered";
  const showPlannedMap = !showLiveMap && hasFullRoute;
  const nextStatus = nextJobStep(job.status);

  return (
    <div className="fixed inset-0 z-[70] bg-slate-100 overflow-hidden" role="dialog" aria-modal="true" aria-label="Admin live job tracking map">
      {showLiveMap ? (
        <React.Suspense fallback={<div className="absolute inset-0 bg-muted animate-pulse" />}>
          <TrackingMap
            from={{ lat: job.driver_lat, lng: job.driver_lng }}
            to={hasTrackingTarget ? trackingTarget : undefined}
            fromLabel="Driver"
            toLabel={trackingTarget.label}
            fromColor="#ea580c"
            height="100dvh"
            immersive
          />
        </React.Suspense>
      ) : showPlannedMap ? (
        <React.Suspense fallback={<div className="absolute inset-0 bg-muted animate-pulse" />}>
          <RouteMap from={pickup} to={destination} fromLabel="Pickup" toLabel="Destination" height="100dvh" />
        </React.Suspense>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-8 bg-slate-100">
          <Navigation className="w-12 h-12 text-primary mb-3" />
          <p className="text-lg font-bold">{job.status === "confirmed" ? "Waiting for the driver's location" : "No live GPS position available"}</p>
          <p className="text-sm text-muted-foreground mt-2 max-w-sm">The map will show the driver's live position as soon as their device sends GPS updates. Ask the driver to open the active job and enable location access.</p>
        </div>
      )}

      <div className="absolute top-0 inset-x-0 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-gradient-to-b from-black/65 to-transparent">
        <div className="flex items-center gap-3">
          <button onClick={onClose} aria-label="Close tracking map" className="w-11 h-11 rounded-full bg-white text-slate-900 shadow-lg flex items-center justify-center">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex-1 min-w-0 rounded-2xl bg-primary text-primary-foreground px-4 py-2.5 shadow-lg text-center">
            <p className="text-[10px] font-semibold text-primary-foreground/75">MOVEZW ADMIN · LIVE TRACKING</p>
            <p className="font-bold truncate">{STATUS_LABELS[job.status] || job.status}</p>
          </div>
        </div>
      </div>

      <div className="absolute bottom-0 inset-x-0 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-xl rounded-2xl border border-border bg-card/95 backdrop-blur-md p-3 shadow-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold flex items-center gap-2"><Radio className="w-4 h-4 text-primary" />{showLiveMap ? "Driver's current position" : "Planned journey"}</p>
            <span className="text-xs text-muted-foreground">{job.driver_location_updated_at ? `Updated ${timeAgo(job.driver_location_updated_at)}` : "Waiting for GPS"}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {showLiveMap
              ? hasTrackingTarget ? `Live driver position and remaining route to ${trackingTarget.label.toLowerCase()}.` : "Showing the driver's last reported GPS position."
              : showPlannedMap ? "Showing the planned route. Live driver position appears when GPS sharing starts." : "No route coordinates or live driver position are available yet."}
          </p>
          {nextStatus && onAdvance && (
            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <div><p className="text-xs text-muted-foreground">Current progress</p><p className="text-sm font-semibold">{STATUS_LABELS[job.status]}</p></div>
              <button type="button" disabled={busy} onClick={() => onAdvance(job, nextStatus)} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Mark as {STATUS_LABELS[nextStatus]}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
