import React, { useEffect, useState } from "react";
import { Filter, Loader2, Truck } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { toast } from "@/components/ui/use-toast";
import PageHeader from "@/components/shared/PageHeader";

export default function AdminJobSettings() {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.from("marketplace_settings")
      .select("filter_jobs_by_vehicle_size")
      .eq("id", "global")
      .single()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          toast({ title: "Could not load job-filter settings", description: error.message, variant: "destructive" });
        } else {
          setEnabled(Boolean(data?.filter_jobs_by_vehicle_size));
        }
        setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const save = async (next) => {
    if (saving) return;
    setSaving(true);
    const { error } = await supabase.from("marketplace_settings")
      .update({ filter_jobs_by_vehicle_size: next, updated_at: new Date().toISOString() })
      .eq("id", "global");
    if (error) {
      toast({ title: "Could not save job-filter setting", description: error.message, variant: "destructive" });
    } else {
      setEnabled(next);
      toast({
        title: next ? "Truck-size filtering enabled" : "Truck-size filtering disabled",
        description: next
          ? "New job alerts and the drivers' open-job lists will be filtered by vehicle category."
          : "All approved online drivers will receive job alerts for every vehicle category.",
      });
    }
    setSaving(false);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Job filtering" subtitle="Control truck-size filtering across the MoveZW driver marketplace." icon={Filter} />
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Truck className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Filter job alerts by truck size</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {enabled
                ? "Enabled — drivers will only be alerted to jobs in the matching vehicle category."
                : "Disabled — every approved, online driver can receive alerts for all vehicle categories, regardless of truck size."}
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              This is a marketplace-wide setting controlled by administrators. It does not change the vehicle-capacity checks applied when a driver submits a bid.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Filter job alerts by truck size"
            disabled={loading || saving}
            onClick={() => void save(!enabled)}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${enabled ? "bg-primary" : "bg-muted-foreground/30"}`}
          >
            {saving ? <Loader2 className="absolute left-1/2 h-4 w-4 -translate-x-1/2 animate-spin text-white" /> : (
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? "translate-x-6" : "translate-x-1"}`} />
            )}
          </button>
        </div>
        {loading && <p className="mt-4 text-xs text-muted-foreground">Loading saved setting…</p>}
      </section>
    </div>
  );
}
