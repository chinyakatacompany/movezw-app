import React, { useCallback, useEffect, useState } from "react";
import { CreditCard, Percent, Wallet } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import PageHeader from "@/components/shared/PageHeader";
import KPICard from "@/components/shared/KPICard";
import DataTable from "@/components/shared/DataTable";
import { ErrorState, LoadingScreen } from "@/components/shared/Loaders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatDate, formatMoney } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";

export default function AdminFleetSubscriptions() {
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({ enabled: false, rate: "10", commission: "8", lowBalance: "5" });
  const [wallets, setWallets] = useState([]);
  const [topUps, setTopUps] = useState([]);
  const [businesses, setBusinesses] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const [settingsResult, walletsResult, topUpsResult, businessesResult] = await Promise.all([
        supabase.from("fleet_subscription_settings").select("*").eq("singleton", true).maybeSingle(),
        supabase.from("fleet_subscriptions").select("*").order("updated_at", { ascending: false }),
        supabase.from("fleet_top_up_requests").select("*").order("created_at", { ascending: false }).limit(200),
        supabase.from("businesses").select("id, company_name").order("created_at", { ascending: false }).limit(500),
      ]);
      const failed = [settingsResult, walletsResult, topUpsResult, businessesResult].find((result) => result.error);
      if (failed) throw failed.error;
      setSettings(settingsResult.data);
      setForm({
        enabled: settingsResult.data?.enabled || false,
        rate: String(Number(settingsResult.data?.subscription_rate || 0) * 100),
        commission: String(Number(settingsResult.data?.fleet_commission_rate || 0) * 100),
        lowBalance: String(settingsResult.data?.low_balance_threshold || 0),
      });
      setWallets(walletsResult.data || []);
      setTopUps(topUpsResult.data || []);
      setBusinesses(Object.fromEntries((businessesResult.data || []).map((business) => [business.id, business.company_name])));
    } catch (loadError) {
      console.error("Could not load fleet subscription data:", loadError);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveSettings = async (event) => {
    event.preventDefault();
    setSaving(true);
    const { error: updateError } = await supabase.rpc("update_fleet_subscription_settings", {
      p_enabled: form.enabled,
      p_rate: Number(form.rate) / 100,
      p_fleet_commission_rate: Number(form.commission) / 100,
      p_low_balance: Number(form.lowBalance),
    });
    if (updateError) toast({ title: "Could not save subscription settings", description: updateError.message, variant: "destructive" });
    else {
      toast({ title: "Fleet subscription settings saved" });
      await load();
    }
    setSaving(false);
  };

  const reviewTopUp = async (row, approve) => {
    setBusyId(row.id);
    const { error: reviewError } = await supabase.rpc("review_fleet_top_up", {
      p_request_id: row.id,
      p_approve: approve,
      p_admin_note: null,
    });
    if (reviewError) toast({ title: "Could not review top-up", description: reviewError.message, variant: "destructive" });
    else {
      toast({ title: approve ? "Top-up approved" : "Top-up rejected", description: `${businesses[row.business_id] || "Fleet"} · ${formatMoney(row.amount)}` });
      await load();
    }
    setBusyId(null);
  };

  const toggleAccess = async (wallet) => {
    setBusyId(wallet.id);
    const disabled = !wallet.access_disabled;
    const { error: accessError } = await supabase.rpc("set_fleet_subscription_access", {
      p_business_id: wallet.business_id,
      p_access_disabled: disabled,
    });
    if (accessError) toast({ title: "Could not update fleet access", description: accessError.message, variant: "destructive" });
    else {
      toast({ title: disabled ? "Fleet subscription access disabled" : "Fleet subscription access enabled" });
      await load();
    }
    setBusyId(null);
  };

  const topUpColumns = [
    { key: "created_at", header: "Requested", render: (row) => formatDate(row.created_at) },
    { key: "business_id", header: "Fleet", render: (row) => businesses[row.business_id] || "Fleet" },
    { key: "amount", header: "Amount", render: (row) => formatMoney(row.amount) },
    { key: "payment_reference", header: "Payment reference" },
    { key: "payer_phone", header: "Payer phone", render: (row) => row.payer_phone || "—" },
    { key: "status", header: "Status", render: (row) => <span className="capitalize">{row.status}</span> },
    { key: "actions", header: "Review", render: (row) => row.status !== "pending" ? "Reviewed" : <div className="flex gap-2"><Button size="sm" disabled={busyId === row.id} onClick={() => reviewTopUp(row, true)}>Approve</Button><Button size="sm" variant="outline" disabled={busyId === row.id} onClick={() => reviewTopUp(row, false)}>Reject</Button></div> },
  ];
  const walletColumns = [
    { key: "business_id", header: "Fleet", render: (row) => businesses[row.business_id] || "Fleet" },
    { key: "balance", header: "Balance", render: (row) => formatMoney(row.balance) },
    { key: "total_top_up", header: "Total top-ups", render: (row) => formatMoney(row.total_top_up) },
    { key: "total_deductions", header: "Total deductions", render: (row) => formatMoney(row.total_deductions) },
    { key: "access_disabled", header: "Access", render: (row) => <div className="flex items-center gap-2"><span>{row.access_disabled ? "Disabled" : "Enabled"}</span><Button size="sm" variant="outline" disabled={busyId === row.id} onClick={() => toggleAccess(row)}>{row.access_disabled ? "Enable" : "Disable"}</Button></div> },
  ];

  if (loading) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><LoadingScreen label="Loading subscription settings…" /></div>;
  if (error) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><ErrorState message="We couldn't load fleet subscriptions." onRetry={load} /></div>;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      <PageHeader title="Fleet subscriptions" subtitle="Control subscription rates and verify wallet top-ups." icon={CreditCard} />
      <div className="grid gap-4 sm:grid-cols-2">
        <KPICard icon={Wallet} label="Fleet wallets" value={wallets.length} tone="primary" />
        <KPICard icon={Percent} label="Pending top-ups" value={topUps.filter((row) => row.status === "pending").length} tone="accent" />
      </div>
      <form onSubmit={saveSettings} className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <h2 className="font-semibold">Subscription settings</h2>
        <div className="flex items-center justify-between gap-4"><div><Label htmlFor="fleet-subscriptions-enabled">Enable subscriptions</Label><p className="text-sm text-muted-foreground">When on, fleets need a positive wallet balance to see open jobs.</p></div><Switch id="fleet-subscriptions-enabled" checked={form.enabled} onCheckedChange={(enabled) => setForm((current) => ({ ...current, enabled }))} /></div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2"><Label htmlFor="subscription-rate">Subscription rate (%)</Label><Input id="subscription-rate" type="number" min="0" max="50" step="0.1" required value={form.rate} onChange={(event) => setForm((current) => ({ ...current, rate: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="fleet-commission">Fleet commission (%)</Label><Input id="fleet-commission" type="number" min="0" max="50" step="0.1" required value={form.commission} onChange={(event) => setForm((current) => ({ ...current, commission: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="low-balance">Low-balance threshold</Label><Input id="low-balance" type="number" min="0" step="0.01" required value={form.lowBalance} onChange={(event) => setForm((current) => ({ ...current, lowBalance: event.target.value }))} /></div>
        </div>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save settings"}</Button>
      </form>
      <section className="space-y-3"><h2 className="font-semibold">Wallet top-up requests</h2><DataTable columns={topUpColumns} data={topUps} searchKeys={["payment_reference", "status"]} emptyTitle="No top-up requests" /></section>
      <section className="space-y-3"><h2 className="font-semibold">Fleet wallets</h2><DataTable columns={walletColumns} data={wallets} searchKeys={["business_id"]} emptyTitle="No subscription wallets created" /></section>
    </div>
  );
}
