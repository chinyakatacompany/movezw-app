import React, { useCallback, useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { ArrowLeft, Receipt, Wallet } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import PageHeader from "@/components/shared/PageHeader";
import KPICard from "@/components/shared/KPICard";
import DataTable from "@/components/shared/DataTable";
import { ErrorState, LoadingScreen } from "@/components/shared/Loaders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatMoney } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";

export default function BusinessWallet() {
  const { user } = useAuth();
  const { isOwner } = useOutletContext();
  const [business, setBusiness] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [topUps, setTopUps] = useState([]);
  const [amount, setAmount] = useState("");
  const [payerPhone, setPayerPhone] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const { data: rows, error: businessError } = await supabase.rpc("my_fleet_businesses");
      if (businessError) throw businessError;
      const currentBusiness = rows?.[0] || null;
      setBusiness(currentBusiness);
      if (!currentBusiness) return;
      const [walletResult, txResult, topupResult] = await Promise.all([
        supabase.from("fleet_subscriptions").select("*").eq("business_id", currentBusiness.id).maybeSingle(),
        supabase.from("fleet_subscription_transactions").select("*").eq("business_id", currentBusiness.id).order("created_at", { ascending: false }).limit(50),
        supabase.from("fleet_top_up_requests").select("*").eq("business_id", currentBusiness.id).order("created_at", { ascending: false }).limit(20),
      ]);
      if (walletResult.error) throw walletResult.error;
      if (txResult.error) throw txResult.error;
      if (topupResult.error) throw topupResult.error;
      setWallet(walletResult.data);
      setTransactions(txResult.data || []);
      setTopUps(topupResult.data || []);
    } catch (loadError) {
      console.error("Could not load fleet wallet:", loadError);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => { load(); }, [load]);

  const requestTopUp = async (event) => {
    event.preventDefault();
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || !paymentReference.trim()) {
      toast({ title: "Enter a valid amount and payment reference", variant: "destructive" });
      return;
    }
    setSaving(true);
    const { error: requestError } = await supabase.rpc("request_fleet_top_up", {
      p_amount: numericAmount,
      p_payer_phone: payerPhone.trim() || null,
      p_payment_reference: paymentReference.trim(),
    });
    if (requestError) {
      toast({ title: "Could not submit top-up request", description: requestError.message, variant: "destructive" });
    } else {
      setAmount("");
      setPaymentReference("");
      toast({ title: "Top-up request submitted", description: "The wallet will update after an administrator verifies payment." });
      await load();
    }
    setSaving(false);
  };

  const transactionColumns = [
    { key: "created_at", header: "Date", render: (row) => formatDate(row.created_at) },
    { key: "note", header: "Description", render: (row) => row.note || (row.type === "topup" ? "Top-up" : "Subscription charge") },
    { key: "reference", header: "Reference", render: (row) => <span className="font-mono text-xs">{row.reference}</span> },
    { key: "amount", header: "Amount", render: (row) => <span className={row.direction === "in" ? "font-semibold text-emerald-600" : "font-semibold text-red-600"}>{row.direction === "in" ? "+" : "−"}{formatMoney(row.amount)}</span> },
    { key: "balance_after", header: "Balance", render: (row) => formatMoney(row.balance_after) },
  ];
  const topUpColumns = [
    { key: "created_at", header: "Requested", render: (row) => formatDate(row.created_at) },
    { key: "amount", header: "Amount", render: (row) => formatMoney(row.amount) },
    { key: "payment_reference", header: "Payment reference", render: (row) => row.payment_reference },
    { key: "status", header: "Status", render: (row) => <span className="capitalize">{row.status}</span> },
    { key: "admin_note", header: "Admin note", render: (row) => row.admin_note || "—" },
  ];

  if (!isOwner) return <div className="mx-auto max-w-3xl p-6"><h1 className="text-lg font-semibold">Owner access required</h1><p className="mt-2 text-sm text-muted-foreground">Fleet subscription balances and top-up requests are visible only to the fleet owner.</p><Link to="/business" className="mt-4 inline-flex text-sm text-primary hover:underline">Return to fleet dashboard</Link></div>;
  if (loading) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><LoadingScreen label="Loading fleet wallet…" /></div>;
  if (error) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><ErrorState message="We couldn't load the fleet subscription wallet." onRetry={load} /></div>;
  if (!business) return <div className="p-4 sm:p-6 max-w-6xl mx-auto">No fleet business was found.</div>;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      <Link to="/business" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Fleet dashboard</Link>
      <PageHeader title="Subscription wallet" subtitle="Request a top-up and review wallet activity." icon={Wallet} />
      <div className="grid gap-4 lg:grid-cols-2">
        <KPICard icon={Wallet} label="Available balance" value={formatMoney(wallet?.balance || 0)} tone={wallet?.access_disabled ? "rose" : "primary"} sub={wallet?.access_disabled ? "Wallet access disabled by MoveZW" : "Top-ups require administrator verification"} />
        <KPICard icon={Receipt} label="Total deductions" value={formatMoney(wallet?.total_deductions || 0)} tone="accent" sub="Fleet subscription charges" />
      </div>
      <form onSubmit={requestTopUp} className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div><h2 className="font-semibold">Request a wallet top-up</h2><p className="mt-1 text-sm text-muted-foreground">Enter the payment reference after making your payment. The balance changes only after an administrator confirms it.</p></div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2"><Label htmlFor="topup-amount">Amount</Label><Input id="topup-amount" type="number" min="0.01" max="5000" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="payer-phone">Payer phone (optional)</Label><Input id="payer-phone" type="tel" value={payerPhone} onChange={(event) => setPayerPhone(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="payment-reference">Payment reference</Label><Input id="payment-reference" required value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} /></div>
        </div>
        <Button type="submit" disabled={saving}>{saving ? "Submitting…" : "Submit top-up request"}</Button>
      </form>
      <section className="space-y-3"><h2 className="font-semibold">Top-up requests</h2><DataTable columns={topUpColumns} data={topUps} searchKeys={["payment_reference", "status"]} emptyTitle="No top-up requests yet" /></section>
      <section className="space-y-3"><h2 className="font-semibold">Wallet transactions</h2><DataTable columns={transactionColumns} data={transactions} searchKeys={["note", "reference"]} emptyTitle="No wallet activity yet" emptySubtitle="Approved top-ups and subscription charges will appear here." /></section>
    </div>
  );
}
