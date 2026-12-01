import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeft, MapPin, Navigation, DollarSign, Clock, Calendar, Loader2, Package, Zap, LocateFixed, Minus, Plus, Layers, Map as MapIcon } from "lucide-react";
import { Dialog, DialogTrigger, DialogContent, DialogTitle } from "@/components/ui/dialog";
import PhotoUpload from "@/components/PhotoUpload";
import AddressSearchInput from "@/components/AddressSearchInput";
import { CARGO_TYPES, PAYMENT_TERMS, formatMoney, normalizePaymentSplit } from "@/lib/movezw";
import { notifyMatchingReturnLoadDriversForRequest, fetchRoadDistanceKm } from "@/lib/matching";
import { toast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { geolocationUnavailableReason, formatReverseAddress } from "@/lib/geo";
import { RECOMMENDED_CUSTOMER_RATE_PER_KM, MINIMUM_CUSTOMER_RATE_PER_KM, minimumCustomerBudget } from "@/lib/pricing";

const RouteMap = React.lazy(() => import("@/components/RouteMap"));

// Sensible ceiling on how many loads one submit can post — a fat-fingered
// large number would flood the open-jobs feed for every nearby driver with
// near-duplicate postings.
const MAX_LOADS = 10;

// Recommended $/km by vehicle size, shown to the customer as a starting
// point for their budget — bigger trucks cost more to run, so a flat rate
// across all vehicle types either overpays for a van or underpays for an
// articulated truck. The selected vehicle and entered cargo weight also
// determine which vehicle-capacity group receives the new-job alert.
const VEHICLE_CATEGORIES = ['Cargo Van', 'Pickup', '1–4 tonnes', '5–10 tonnes', '11–20 tonnes', '20 tonnes and above'];
const RATE_PER_KM = {
  "1–4 tonnes": 1.5, "5–10 tonnes": 2, "11–20 tonnes": 2.5, "20 tonnes and above": 3,
  "Small Delivery Vehicle": 1,
  Pickup: 1.2,
  "Cargo Van": 1.2,
  "1 Ton Truck": 1.25,
  "3 Ton Truck": 1.5,
  "5 Ton Truck": 1.5,
  "10 Ton Truck": 2,
  "15 Ton Truck": 2.25,
  "20 Ton Truck": 2.5,
  "30 Ton Truck": 2.75,
  "40 Ton Truck": 3,
  "Articulated Truck": 3,
};

export default function CreateRequest() {
  const [pickerOpen, setPickerOpen] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form, setForm] = useState({
    pickup_location: "",
    destination: "",
    cargo_type: "Furniture",
    cargo_weight: "",
    cargo_description: "",
    vehicle_type: "Cargo Van",
    timing: "now",
    scheduled_date: "",
    budget: "",
    payment_terms: "unspecified",
    payment_split: "",
  });
  const [loads, setLoads] = useState(1);
  const [stops, setStops] = useState([]);
  const changeStop = (id, patch) => setStops(items => items.map(s => s.id === id ? {...s, ...patch} : s));
  const moveStop = (index, offset) => setStops(items => { const next = [...items]; [next[index], next[index+offset]] = [next[index+offset], next[index]]; return next; });
  const [showRouteMap, setShowRouteMap] = useState(false);
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pickupCoords, setPickupCoords] = useState(null);
  const [destinationCoords, setDestinationCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [tripKm, setTripKm] = useState(null);
  const [distanceLoading, setDistanceLoading] = useState(false);
  const [distanceFailed, setDistanceFailed] = useState(false);
  const [distanceRetryToken, setDistanceRetryToken] = useState(0);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  // Recomputes the moment both ends are pinned to real coordinates — a
  // typed address with no selected suggestion has nothing to measure, so
  // the recommendation just doesn't show rather than guessing. Only ever
  // uses the real road distance (fetchRoadDistanceKm already retries a
  // couple of times internally) — a straight-line distance under-counts
  // actual driving distance, often significantly on Zimbabwe's road
  // network, so a recommendation built on it would be wrong in a way
  // that's hard for a customer to notice. On failure this shows a
  // retry affordance rather than silently falling back to a worse number.
  useEffect(() => {
    if (!pickupCoords || !destinationCoords || stops.some(s => s.lat == null || s.lng == null)) {
      setDistanceLoading(false);
      setTripKm(null);
      setDistanceFailed(false);
      return;
    }
    let active = true;
    setTripKm(null);
    setDistanceLoading(true);
    setDistanceFailed(false);
    (async () => {
      const roadKm = await fetchRoadDistanceKm(pickupCoords, destinationCoords, 2, stops);
      if (!active) return;
      setDistanceLoading(false);
      if (roadKm != null) setTripKm(roadKm);
      else setDistanceFailed(true);
    })();
    return () => { active = false; };
  }, [pickupCoords, destinationCoords, distanceRetryToken, stops]);

  const recommendedRate = Math.max(RECOMMENDED_CUSTOMER_RATE_PER_KM, RATE_PER_KM[form.vehicle_type] ?? RECOMMENDED_CUSTOMER_RATE_PER_KM);
  const minimumBudget = tripKm != null ? minimumCustomerBudget(tripKm) : null;
  const recommendedPrice = tripKm != null ? Math.max(minimumBudget, Math.round(recommendedRate * tripKm)) : null;

  const useMyLocation = () => {
    const reason = geolocationUnavailableReason();
    if (reason) {
      toast({ title: "Location not available", description: reason, variant: "destructive" });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPickupCoords(coords);
        setLocating(false);
        toast({ title: "Location captured", description: "Your exact pickup location has been saved." });
        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${coords.lat}&lon=${coords.lng}&zoom=18&addressdetails=1`);
          const data = await res.json();
          const label = formatReverseAddress(data);
          if (label) set("pickup_location", label);
        } catch (_) {
          // Best-effort — keep the GPS coordinates even if we can't resolve an address string.
        }
      },
      (err) => {
        setLocating(false);
        toast({ title: "Could not get location", description: err.message || "Please allow location access and try again.", variant: "destructive" });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const submit = async (e) => {
    e.preventDefault();
    if (stops.some(s => !s.label.trim() || s.lat == null || s.lng == null)) { toast({title: "Select an exact location for every stop", variant: "destructive"}); return; }
    if (!pickupCoords || !destinationCoords || tripKm == null || distanceLoading || distanceFailed) {
      toast({ title: "Calculate the complete road distance first", description: "Select the pickup, destination and every stop from the location suggestions. MoveZW needs the full road distance to enforce its minimum price.", variant: "destructive" });
      return;
    }
    if (!Number.isFinite(Number(form.budget)) || Number(form.budget) < minimumBudget) {
      toast({ title: "Budget is below MoveZW minimum", description: "The minimum for this " + tripKm.toFixed(1) + " km road journey is $" + minimumBudget + " ($1.50 per km). Enter at least $" + minimumBudget + ".", variant: "destructive" });
      return;
    }
    const paymentSplit = form.payment_terms === "split" ? normalizePaymentSplit(form.payment_split) : null;
    if (form.payment_terms === "split" && !paymentSplit) {
      toast({
        title: "Enter a valid payment split",
        description: "Use two percentages that total 100, for example 80/20, 20/80 or 65/35.",
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      const basePayload = {
        customer_id: user.id,
        customer_name: user.full_name || user.email,
        pickup_location: form.pickup_location,
        pickup_lat: pickupCoords?.lat ?? null,
        pickup_lng: pickupCoords?.lng ?? null,
        destination: form.destination,
        destination_lat: destinationCoords?.lat ?? null,
        destination_lng: destinationCoords?.lng ?? null,
        ...(stops.length ? { intermediate_stops: stops.map(({id, ...stop}) => stop) } : {}),
        route_distance_km: Number((Math.ceil(tripKm * 1000) / 1000).toFixed(3)),
        cargo_type: form.cargo_type,
        vehicle_category: form.vehicle_type,
        cargo_weight: form.cargo_weight || null,
        cargo_description: form.cargo_description,
        photos,
        timing: form.timing,
        scheduled_date: form.timing === "scheduled" ? new Date(form.scheduled_date).toISOString() : null,
        // Budget entered is per load — each row in the batch posts at the
        // same price, not the price divided or multiplied.
        budget: Number(form.budget) || 0,
        payment_terms: paymentSplit || form.payment_terms,
        status: "open",
      };

      // More than one load posts N independent, separately-biddable rows
      // (a different driver can take each one) rather than a single job
      // asking for N loads at once — batch_id just lets the customer's own
      // job list group them as "Load 1 of 2" etc.
      const batchId = loads > 1 ? crypto.randomUUID() : null;
      const rows = Array.from({ length: loads }, (_, i) => ({
        ...basePayload,
        batch_id: batchId,
        batch_index: loads > 1 ? i + 1 : null,
        batch_total: loads > 1 ? loads : null,
      }));

      const { data, error } = await supabase
        .from("transport_requests")
        .insert(rows)
        .select();

      if (error) throw error;

      await Promise.all(
        data.map(async (row) => {
          try { await notifyMatchingReturnLoadDriversForRequest(row); } catch (e) { console.error("Failed to notify return-load drivers:", e); }
        })
      );

      if (loads > 1) {
        toast({ title: `${loads} loads posted`, description: "Stay here for live quotes. Your other loads are available from Home." });
        navigate(`/customer/request/${data[0].id}`);
      } else {
        toast({ title: "Request posted", description: "Stay here and incoming driver quotes will appear automatically." });
        navigate(`/customer/request/${data[0].id}`);
      }
    } catch (err) {
      toast({ title: "Could not post request", description: err.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-4 pb-8">
      <button onClick={() => navigate(-1)} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-4">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      <h1 className="text-2xl font-bold tracking-tight mb-1">New transport request</h1>
      <p className="text-sm text-muted-foreground mb-6">Tell drivers what you need moved and get competitive quotes.</p>

      <form onSubmit={submit} className="space-y-5">
        <div className="bg-card rounded-2xl border border-border p-4 space-y-4">
          <h2 className="text-sm font-semibold flex items-center gap-2"><MapPin className="w-4 h-4 text-primary" /> Locations</h2>
          <div className="space-y-2">
            <Label htmlFor="pickup">Pickup location</Label>
            <AddressSearchInput
              id="pickup"
              icon={MapPin}
              iconClassName="text-primary"
              placeholder="e.g. Avondale, Harare"
              value={form.pickup_location}
              onChange={(text) => { set("pickup_location", text); setPickupCoords(null); }}
              onSelect={({ lat, lng, label }) => { set("pickup_location", label); setPickupCoords({ lat, lng }); }}
              required
            />
            <button
              type="button"
              onClick={useMyLocation}
              disabled={locating}
              className={cn(
                "flex items-center gap-2 text-sm font-semibold rounded-xl px-3.5 py-2.5 border-2 transition-colors w-full justify-center",
                pickupCoords
                  ? "text-emerald-700 bg-emerald-50 border-emerald-300"
                  : "text-primary bg-primary/10 border-primary/30 hover:bg-primary/15"
              )}
            >
              {locating ? <Loader2 className="w-4 h-4 animate-spin" /> : <LocateFixed className="w-4 h-4" />}
              {locating ? "Getting your location..." : pickupCoords ? "Exact location captured ✓" : "Use my current location"}
            </button>
          </div>
          {stops.map((stop, index) => <div key={stop.id} className="space-y-2 rounded-xl border p-3">
            <div className="flex items-center justify-between gap-2"><Label htmlFor={stop.id}>Stop {index + 1}</Label><div className="flex gap-3">
              <button type="button" disabled={!index} onClick={() => moveStop(index, -1)} aria-label="Move stop up">↑</button>
              <button type="button" disabled={index === stops.length - 1} onClick={() => moveStop(index, 1)} aria-label="Move stop down">↓</button>
              <button type="button" className="text-destructive text-xs" onClick={() => setStops(items => items.filter(s => s.id !== stop.id))}>Remove</button>
            </div></div>
            <AddressSearchInput id={stop.id} icon={MapPin} placeholder="Search or pin stop" value={stop.label} onChange={label => changeStop(stop.id, {label, lat:null, lng:null})} onSelect={({label,lat,lng}) => changeStop(stop.id,{label,lat,lng})} required />
            <select aria-label="Stop purpose" className="w-full rounded-md border bg-background p-2 text-sm" value={stop.type} onChange={e => changeStop(stop.id,{type:e.target.value})}><option value="pickup">Collect goods</option><option value="dropoff">Drop off goods</option><option value="both">Collect and drop off</option></select>
          </div>)}
          {stops.length < 8 && <Button type="button" variant="outline" className="w-full" onClick={() => setStops(items => [...items, {id:crypto.randomUUID(),label:"",lat:null,lng:null,type:"dropoff"}])}><Plus className="w-4 h-4 mr-2"/> Add another stop (optional)</Button>}
          <div className="space-y-2">
            <Label htmlFor="dest">Final destination</Label>
            <AddressSearchInput
              id="dest"
              icon={Navigation}
              placeholder="e.g. Gweru CBD"
              value={form.destination}
              onChange={(text) => { set("destination", text); setDestinationCoords(null); }}
              onSelect={({ lat, lng, label }) => { set("destination", label); setDestinationCoords({ lat, lng }); }}
              required
            />
          </div>
          {pickupCoords && destinationCoords && stops.every(s => s.lat != null && s.lng != null) && (
            <>
              <button
                type="button"
                onClick={() => setShowRouteMap((v) => !v)}
                className="w-full flex items-center justify-center gap-2 h-10 rounded-xl bg-primary/10 border-2 border-primary/30 text-primary font-semibold text-sm hover:bg-primary/15 transition-colors"
              >
                <MapIcon className="w-4 h-4" /> {showRouteMap ? "Hide route map" : "Show complete route"}
              </button>
              {showRouteMap && (
                <React.Suspense fallback={<div className="h-[220px] rounded-xl bg-muted animate-pulse" />}>
                  <RouteMap from={pickupCoords} to={destinationCoords} waypoints={stops} fromLabel="Pickup" toLabel="Destination" height={220} />
                </React.Suspense>
              )}
            </>
          )}
        </div>

        <div className="bg-card rounded-2xl border border-border p-4 space-y-4">
          <h2 className="text-sm font-semibold flex items-center gap-2"><Package className="w-4 h-4 text-primary" /> Cargo details</h2>
          <div>
            <Label className="mb-2 block">Cargo type</Label>
            <div className="grid grid-cols-3 gap-2">
              {CARGO_TYPES.map((t) => (
                <button key={t} type="button" onClick={() => set("cargo_type", t)}
                  className={cn("rounded-xl border-2 px-2 py-2.5 text-center transition-all",
                    form.cargo_type === t ? "border-primary bg-primary/5" : "border-border hover:border-primary/40")}>
                  <span className="text-lg block leading-none mb-1">
                    {t === "Furniture" ? "🛋️" : t === "Building Materials" ? "🧱" : t === "Groceries" ? "🛒" : t === "Farm Produce" ? "🌾" : t === "Parcels" ? "📦" : "📦"}
                  </span>
                  <span className="text-[11px] font-medium leading-tight">{t}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="weight">Weight (optional)</Label>
              <Input id="weight" placeholder="e.g. 500kg" value={form.cargo_weight} onChange={(e) => set("cargo_weight", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vehicle">Vehicle type needed</Label>
              <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
                <DialogTrigger asChild><button type="button" id="vehicle" className="w-full rounded-md border px-3 py-2 flex justify-between">{form.vehicle_type}<span aria-hidden="true">⌄</span></button></DialogTrigger>
                <DialogContent className="max-h-[85dvh] overflow-auto">
                  <DialogTitle>Choose your vehicle</DialogTitle>
                  <div className="grid grid-cols-2 gap-2">
                    {VEHICLE_CATEGORIES.map((category, index) => (
                      <button type="button" key={category} aria-pressed={category === form.vehicle_type}
                        className={cn("rounded-xl border bg-white p-2 text-sm font-semibold text-black", category === form.vehicle_type && "border-primary ring-1 ring-primary")}
                        onClick={() => { set("vehicle_type", category); setPickerOpen(false); }}>
                        <img src={`/vehicles/category-${index}.webp`} alt="" className="aspect-[2/1] w-full object-contain" />
                        {category}
                      </button>
                    ))}
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="desc">Describe your cargo</Label>
            <Textarea id="desc" placeholder="e.g. Two-seater sofa, a coffee table and 4 boxes of clothes" value={form.cargo_description} onChange={(e) => set("cargo_description", e.target.value)} rows={3} required />
          </div>
          <div className="space-y-2">
            <Label>Photos (up to 5)</Label>
            <PhotoUpload value={photos} onChange={setPhotos} max={5} />
          </div>
        </div>

        <div className="bg-card rounded-2xl border border-border p-4 space-y-4">
          <h2 className="text-sm font-semibold flex items-center gap-2"><Clock className="w-4 h-4 text-primary" /> Timing & budget</h2>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => set("timing", "now")}
              className={cn("rounded-xl border-2 p-3 text-left transition-all", form.timing === "now" ? "border-primary bg-primary/5" : "border-border hover:border-primary/40")}>
              <Zap className="w-4 h-4 text-primary mb-1" />
              <p className="text-sm font-semibold">Now</p>
              <p className="text-[11px] text-muted-foreground">As soon as possible</p>
            </button>
            <button type="button" onClick={() => set("timing", "scheduled")}
              className={cn("rounded-xl border-2 p-3 text-left transition-all", form.timing === "scheduled" ? "border-primary bg-primary/5" : "border-border hover:border-primary/40")}>
              <Calendar className="w-4 h-4 text-primary mb-1" />
              <p className="text-sm font-semibold">Schedule</p>
              <p className="text-[11px] text-muted-foreground">Pick a date & time</p>
            </button>
          </div>
          {form.timing === "scheduled" && (
            <div className="space-y-2">
              <Label htmlFor="sched">When do you need it?</Label>
              <Input id="sched" type="datetime-local" value={form.scheduled_date} onChange={(e) => set("scheduled_date", e.target.value)} required />
            </div>
          )}
          <div className="space-y-2">
            <Label className="flex items-center gap-1.5"><Layers className="w-3.5 h-3.5" /> Number of loads</Label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setLoads((n) => Math.max(1, n - 1))}
                className="w-10 h-10 rounded-xl border-2 border-border flex items-center justify-center text-muted-foreground hover:border-primary/40 disabled:opacity-40"
                disabled={loads <= 1}
                aria-label="Fewer loads"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="text-lg font-bold w-8 text-center">{loads}</span>
              <button
                type="button"
                onClick={() => setLoads((n) => Math.min(MAX_LOADS, n + 1))}
                className="w-10 h-10 rounded-xl border-2 border-border flex items-center justify-center text-muted-foreground hover:border-primary/40 disabled:opacity-40"
                disabled={loads >= MAX_LOADS}
                aria-label="More loads"
              >
                <Plus className="w-4 h-4" />
              </button>
              <span className="text-xs text-muted-foreground">e.g. 2 truckloads of the same cargo</span>
            </div>
            {loads > 1 && (
              <p className="text-xs text-accent font-medium">
                This posts {loads} separate requests, each bid on individually by drivers.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="budget">{loads > 1 ? "Budget per load (USD)" : "Your suggested budget (USD)"}</Label>
            {recommendedPrice != null && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/5 border border-primary/20 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-primary">Recommended: {formatMoney(recommendedPrice)}</p>
                  <p className="text-[11px] text-muted-foreground">{tripKm.toFixed(1)} km road distance × ${recommendedRate.toFixed(2)}/km for a {form.vehicle_type}</p>
                </div>
                <button type="button" onClick={() => set("budget", String(recommendedPrice))} className="text-xs font-semibold text-primary underline shrink-0">
                  Use this
                </button>
              </div>
            )}
            {distanceLoading && (
              <div className="flex items-center gap-2 rounded-xl bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> Calculating the recommended price and minimum for this route...
              </div>
            )}
            {distanceFailed && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">Couldn't calculate a route-based recommendation right now.</p>
                <button type="button" onClick={() => setDistanceRetryToken((n) => n + 1)} className="text-xs font-semibold text-primary underline shrink-0">
                  Retry
                </button>
              </div>
            )}
            <div className="relative">
              <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                id="budget" type="number" min={minimumBudget ?? 1} step="1"
                placeholder={recommendedPrice != null ? String(recommendedPrice) : "Calculate the route first"}
                value={form.budget} onChange={(e) => set("budget", e.target.value)} className="pl-10" required
              />
            </div>
            {minimumBudget != null ? (
              <p className="text-xs text-muted-foreground">Minimum allowed: <strong>{formatMoney(minimumBudget)}</strong> ({tripKm.toFixed(1)} km × $1.35/km). You may offer more, but not less.</p>
            ) : distanceLoading ? (
              <p className="text-xs text-muted-foreground">Calculating the complete road distance and minimum budget…</p>
            ) : distanceFailed ? (
              <p className="text-xs text-muted-foreground">The road distance could not be calculated. Retry before posting this request.</p>
            ) : (
              <p className="text-xs text-muted-foreground">Select exact pickup and destination locations to calculate the minimum price of $1.35 per road kilometre.</p>
            )}
            {minimumBudget != null && Number(form.budget) > 0 && Number(form.budget) < minimumBudget && (
              <p className="text-xs text-destructive font-medium">This budget is below the required minimum. Enter at least {formatMoney(minimumBudget)}.</p>
            )}
          </div>
          <div className="space-y-2">
            <Label>Payment terms <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {PAYMENT_TERMS.map((term) => (
                <button
                  key={term.id}
                  type="button"
                  onClick={() => set("payment_terms", term.id)}
                  aria-pressed={form.payment_terms === term.id}
                  className={cn(
                    "rounded-xl border-2 p-3 text-left transition-all",
                    form.payment_terms === term.id
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/40"
                  )}
                >
                  <p className="text-sm font-semibold">{term.label}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{term.description}</p>
                </button>
              ))}
            </div>
            {form.payment_terms === "split" && (
              <div className="space-y-1.5">
                <Label htmlFor="payment_split">Your percentage split</Label>
                <Input
                  id="payment_split"
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 80/20, 20/80 or 65/35"
                  value={form.payment_split}
                  onChange={(e) => set("payment_split", e.target.value)}
                  aria-describedby="payment-split-help"
                  required
                />
                <p id="payment-split-help" className="text-xs text-muted-foreground">
                  First figure is paid before loading; second is paid after delivery. The two figures must total 100.
                </p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">Payment is made directly between you and the driver.</p>
          </div>
        </div>

        <Button type="submit" className="w-full h-12 text-base font-semibold" disabled={loading}>
          {loading ? (<><Loader2 className="w-5 h-5 mr-2 animate-spin" />Posting...</>) : "Post request & get quotes"}
        </Button>
      </form>
    </div>
  );
}
