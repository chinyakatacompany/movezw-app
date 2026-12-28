import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, DollarSign, Fuel, Receipt, Wrench } from "lucide-react";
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

const today = () => new Date().toISOString().slice(0, 10);
const emptyForm = () => ({ type: "service", vehicle_id: "", amount: "", expense_date: today(), odometer_km: "", note: "" });

export default function BusinessExpenses() {
  const { user } = useAuth();
  const [business, setBusiness] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const { data: biz, error: bizError } = await supabase.from("businesses")
        .select("id, company_name").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(1);
      if (bizError) throw bizError;
      const currentBusiness = biz?.[0] || null;
      setBusiness(currentBusiness);
      if (!currentBusiness) {
        setVehicles([]);
        setExpenses([]);
        return;
      }
      const [{ data: vehicleRows, error: vehiclesError }, { data: expenseRows, error: expensesError }] = await Promise.all([
        supabase.from("fleet_vehicles").select("id, plate_number").eq("business_id", currentBusiness.id).order("plate_number"),
        supabase.from("fleet_expenses").select("*").eq("business_id", currentBusiness.id).order("expense_date", { ascending: false }).limit(300),
      ]);
      if (vehiclesError) throw vehiclesError;
      if (expensesError) throw expensesError;
      setVehicles(vehicleRows || []);
      setExpenses(expenseRows || []);
    } catch (loadError) {
      console.error("Could not load fleet expenses:", loadError);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => { load(); }, [load]);

  const totals = useMemo(() => {
    const month = new Date().toISOString().slice(0, 7);
    const sum = (rows) => rows.reduce((total, row) => total + Number(row.amount || 0), 0);
    return {
      all: sum(expenses),
      fuel: sum(expenses.filter((row) => row.type === "fuel")),
      service: sum(expenses.filter((row) => row.type === "service" || row.type === "repair")),
      month: sum(expenses.filter((row) => row.expense_date?.startsWith(month))),
    };
  }, [expenses]);

  const submit = async (event) => {
    event.preventDefault();
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast({ title: "Enter an amount greater than zero", variant: "destructive" });
      return;
    }
    setSaving(true);
    const vehicle = vehicles.find((row) => row.id === form.vehicle_id);
    const { data, error: insertError } = await supabase.from("fleet_expenses").insert({
      business_id: business.id,
      owner_id: user.id,
      recorded_by_id: user.id,
      vehicle_id: vehicle?.id || null,
      vehicle_plate: vehicle?.plate_number || null,
      type: form.type,
      amount,
      expense_date: form.expense_date || today(),
      odometer_km: form.odometer_km ? Number(form.odometer_km) : null,
      note: form.note.trim() || null,
    }).select().single();
    if (insertError) {
      toast({ title: "Could not record expense", description: insertError.message, variant: "destructive" });
    } else {
      setExpenses((current) => [data, ...current]);
      setForm(emptyForm());
      setShowForm(false);
      toast({ title: "Expense recorded" });
    }
    setSaving(false);
  };

  const columns = [
    { key: "expense_date", header: "Date", sortable: true, render: (row) => formatDate(row.expense_date) },
    { key: "vehicle_plate", header: "Vehicle", render: (row) => row.vehicle_plate || "—" },
    { key: "type", header: "Type", render: (row) => <span className="capitalize">{row.type}</span> },
    { key: "note", header: "Description", render: (row) => row.note || "—" },
    { key: "odometer_km", header: "Odometer", render: (row) => row.odometer_km ? `${row.odometer_km} km` : "—" },
    { key: "amount", header: "Amount", sortable: true, render: (row) => <span className="font-semibold text-primary">{formatMoney(row.amount)}</span> },
  ];

  if (loading) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><LoadingScreen label="Loading fleet expenses…" /></div>;
  if (error) return <div className="p-4 sm:p-6 max-w-6xl mx-auto"><ErrorState message="We couldn't load fleet expenses." onRetry={load} /></div>;
  if (!business) return <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4"><Link to="/business" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4" />Fleet dashboard</Link><p>No fleet business was found.</p></div>;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      <Link to="/business" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Fleet dashboard</Link>
      <PageHeader title="Maintenance & expenses" subtitle={`${business.company_name} · Fleet running costs`} icon={Wrench} actions={<Button size="sm" onClick={() => setShowForm((visible) => !visible)}>{showForm ? "Close form" : "Add expense"}</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KPICard icon={DollarSign} label="Total expenses" value={formatMoney(totals.all)} tone="primary" />
        <KPICard icon={Fuel} label="Fuel" value={formatMoney(totals.fuel)} tone="accent" />
        <KPICard icon={Wrench} label="Service & repairs" value={formatMoney(totals.service)} tone="emerald" />
        <KPICard icon={Receipt} label="This month" value={formatMoney(totals.month)} tone="primary" />
      </div>
      {showForm && (
        <form onSubmit={submit} className="rounded-2xl border border-border bg-card p-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2"><Label htmlFor="expense-type">Expense type</Label><select id="expense-type" value={form.type} onChange={(event) => setForm((current) => ({ ...current, type: event.target.value }))} className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"><option value="service">Servicing</option><option value="fuel">Fuel</option><option value="repair">Repairs</option><option value="other">Other</option></select></div>
          <div className="space-y-2"><Label htmlFor="expense-vehicle">Vehicle</Label><select id="expense-vehicle" value={form.vehicle_id} onChange={(event) => setForm((current) => ({ ...current, vehicle_id: event.target.value }))} className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"><option value="">Not vehicle-specific</option>{vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.plate_number}</option>)}</select></div>
          <div className="space-y-2"><Label htmlFor="expense-amount">Amount</Label><Input id="expense-amount" type="number" min="0.01" step="0.01" required value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="expense-date">Date</Label><Input id="expense-date" type="date" required value={form.expense_date} onChange={(event) => setForm((current) => ({ ...current, expense_date: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="expense-odometer">Odometer (km)</Label><Input id="expense-odometer" type="number" min="0" step="0.1" value={form.odometer_km} onChange={(event) => setForm((current) => ({ ...current, odometer_km: event.target.value }))} /></div>
          <div className="space-y-2"><Label htmlFor="expense-note">Description</Label><Input id="expense-note" value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} /></div>
          <div className="sm:col-span-2 lg:col-span-3 flex justify-end"><Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save expense"}</Button></div>
        </form>
      )}
      <DataTable columns={columns} data={expenses} searchKeys={["vehicle_plate", "type", "note"]} emptyTitle="No expenses recorded" emptySubtitle="Add a fuel, servicing, repair, or other fleet expense." />
    </div>
  );
}
