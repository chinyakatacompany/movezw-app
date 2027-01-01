import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, CheckCircle2, Mail, MapPin, Phone, Plus, Search, Trash2, Truck, UserRound, Users, X } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import PageHeader from "@/components/shared/PageHeader";
import { ErrorState, LoadingScreen } from "@/components/shared/Loaders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VEHICLE_TYPES } from "@/lib/movezw";
import { toast } from "@/components/ui/use-toast";
import { getVerificationDocSignedUrl } from "@/lib/documents";

const FILTERS = [{ id: "all", label: "All drivers" }, { id: "active", label: "Linked" }, { id: "invited", label: "Invited" }, { id: "inactive", label: "Inactive" }];
const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "D";

function DriverAvatar({ driver, size = "h-14 w-14" }) {
  return <div className={`${size} flex shrink-0 items-center justify-center overflow-hidden rounded-full border-4 border-[#1e2f5e]/10 bg-[#1e2f5e]/10 font-bold text-[#1e2f5e]`}>
    {driver.profile_picture_url?.startsWith("http") ? <img src={driver.profile_picture_url} alt="" className="h-full w-full object-cover" /> : initials(driver.full_name)}
  </div>;
}

export default function BusinessDrivers() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [business, setBusiness] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  const [inviteChannel, setInviteChannel] = useState("whatsapp");
  const [inviteUrl, setInviteUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [reviewingDriverId, setReviewingDriverId] = useState(null);
  const [deletingInvitationId, setDeletingInvitationId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const { data: row, error: businessError } = await supabase.from("businesses")
        .select("id, company_name").eq("owner_id", user.id).eq("status", "active")
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (businessError) throw businessError;
      if (!row) throw new Error("No active fleet account was found.");
      const { data, error: directoryError } = await supabase.rpc("fleet_business_driver_directory_v3", { p_business_id: row.id });
      if (directoryError) throw directoryError;
      setBusiness(row); setDrivers(data || []);
      setSelectedId((current) => data?.some((d) => d.roster_id === current) ? current : data?.[0]?.roster_id || null);
    } catch (loadError) {
      console.error("Could not load fleet driver directory:", loadError); setError(true);
    } finally { setLoading(false); }
  }, [user?.id]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (loading || !window.location.hash) return undefined;
    const anchor = decodeURIComponent(window.location.hash.slice(1));
    const timer = window.setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drivers.filter((d) => (filter === "all" || d.roster_status === filter)
      && (!q || [d.full_name, d.phone, d.invite_email, d.vehicle_label].some((v) => v?.toLowerCase().includes(q))));
  }, [drivers, filter, search]);
  const selected = filtered.find((d) => d.roster_id === selectedId) || filtered[0] || null;

  const resendInvitation = async (driver) => {
    try {
      const { data, error: inviteError } = await supabase.functions.invoke("fleet-driver-invite", {
        body: { business_id: business.id, roster_id: driver.roster_id, channel: "email", email: driver.invite_email },
      });
      if (inviteError || data?.error) throw new Error(inviteError?.message || data.error);
      toast({ title: "Invitation email sent", description: data?.message || "The driver can complete registration and submit documents." });
      await load();
    } catch (inviteError) {
      toast({ title: "Invitation email was not sent", description: inviteError.message, variant: "destructive" });
    }
  };

  const openDriverDocument = async (path) => {
    if (!path) return;
    try {
      const url = path.startsWith("http://") || path.startsWith("https://") ? path : await getVerificationDocSignedUrl(path);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (openError) {
      toast({ title: "Could not open driver document", description: openError.message, variant: "destructive" });
    }
  };

  const deleteInvitation = async (driver) => {
    if (!driver?.roster_id || deletingInvitationId) return;
    const confirmed = window.confirm("Delete the invitation for " + (driver.full_name || driver.invite_email || "this driver") + "? This only removes an invitation that has not been accepted. It does not delete a MoveZW account.");
    if (!confirmed) return;
    setDeletingInvitationId(driver.roster_id);
    try {
      const { data, error: deleteError } = await supabase.rpc("fleet_manager_delete_driver_invitation", {
        p_roster_id: driver.roster_id,
      });
      if (deleteError) throw deleteError;
      if (!data?.ok) throw new Error(data?.message || "The invitation could not be deleted.");
      toast({ title: "Driver invitation deleted", description: "The unused invitation has been removed from your fleet." });
      setSelectedId((current) => current === driver.roster_id ? null : current);
      await load();
    } catch (deleteError) {
      toast({ title: "Could not delete invitation", description: deleteError.message, variant: "destructive" });
    } finally {
      setDeletingInvitationId(null);
    }
  };

  const reviewDriver = async (driver, approve) => {
    if (!driver?.roster_id || reviewingDriverId) return;
    setReviewingDriverId(driver.roster_id);
    try {
      const { data, error: reviewError } = await supabase.rpc("fleet_manager_review_driver", {
        p_roster_id: driver.roster_id,
        p_approve: approve,
        p_review_note: null,
      });
      if (reviewError) throw reviewError;
      if (!data?.ok) throw new Error(data?.message || "The driver review was not saved.");
      toast({
        title: approve ? "Driver activated in your fleet" : "Driver rejected by your fleet",
        description: approve ? "The driver is now active in your fleet. MoveZW Admin may independently review and unapprove if necessary." : "The driver will not be activated in your fleet.",
      });
      await load();
    } catch (reviewError) {
      toast({ title: "Could not review driver", description: reviewError.message, variant: "destructive" });
    } finally {
      setReviewingDriverId(null);
    }
  };

  const createInvitation = async (event) => {
    event.preventDefault();
    if (!business) return;
    if (inviteChannel === "email" && !inviteEmail.trim()) {
      toast({ title: "Enter the driver's email address", variant: "destructive" });
      return;
    }
    if (inviteChannel === "whatsapp" && !invitePhone.trim()) {
      toast({ title: "Enter the driver's WhatsApp number, including country code", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const { data, error: inviteError } = await supabase.functions.invoke("fleet-driver-invite", {
        body: {
          business_id: business.id,
          channel: inviteChannel === "email" ? "email" : "link",
          email: inviteChannel === "email" ? inviteEmail.trim().toLowerCase() : undefined,
          phone: inviteChannel === "whatsapp" ? invitePhone.trim() : undefined,
        },
      });
      if (inviteError || data?.error) throw new Error(inviteError?.message || data.error);
      if (inviteChannel === "email") {
        toast({ title: "Driver invitation email sent", description: data?.message || "The driver can now register and submit documents." });
        setShowAdd(false);
        setInviteEmail("");
        await load();
      } else {
        const url = data?.invite_url;
        if (!url) throw new Error("The invitation service did not return a registration link.");
        setInviteUrl(url);
        if (inviteChannel === "whatsapp") {
          const digits = invitePhone.replace(/\D/g, "");
          const international = digits.startsWith("0") ? `263${digits.slice(1)}` : digits;
          if (!/^\d{8,15}$/.test(international)) throw new Error("Enter a valid WhatsApp number with country code, for example 263771234567.");
          const message = `You are invited to register as a MoveZW driver for ${business.company_name || "our fleet"}. Open this secure link: ${url}. Complete your profile and documents, confirm your email, then wait for your fleet manager to approve your application.`;
          window.location.assign(`https://wa.me/${international}?text=${encodeURIComponent(message)}`);
        } else {
          await navigator.clipboard.writeText(url);
          toast({ title: "Fleet invitation link copied", description: "Share this link with the driver. It is unique to this fleet and expires in seven days." });
        }
        await load();
      }
    } catch (inviteError) {
      toast({ title: "Could not create driver invitation", description: inviteError.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-5"><LoadingScreen label="Loading fleet drivers…" /></div>;
  if (error) return <div className="p-5"><ErrorState message="We couldn't load the fleet driver directory." onRetry={() => { void load(); }} /></div>;

  const linked = drivers.filter((d) => d.linked_user_id).length;
  const available = drivers.filter((d) => d.availability_status === "online" && d.verification_status === "approved").length;
  const onJob = drivers.filter((d) => d.availability_status === "busy").length;

  return <div className="space-y-5 p-4 sm:p-6">
    <PageHeader title="My Drivers" subtitle={`${business?.company_name || "Fleet"} · Manage registered drivers, contact details and vehicle assignments.`} icon={Users}
      actions={<Button onClick={() => setShowAdd(true)} className="bg-[#1e2f5e] hover:bg-[#263e78]"><Plus className="mr-1 h-4 w-4" /> Register Driver</Button>} />
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[["Total drivers", drivers.length], ["Linked MoveZW accounts", linked], ["Available", available], ["On a job", onJob]].map(([label, value]) =>
        <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-[#1e2f5e]">{value}</p>
        </div>)}
    </div>
    <section id="driver-availability" className="scroll-mt-20 space-y-3">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((item) => <button key={item.id} type="button" onClick={() => setFilter(item.id)} aria-pressed={filter === item.id}
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${filter === item.id ? "bg-[#2363d8] text-white" : "text-slate-600 hover:bg-slate-100"}`}>
            {item.label} ({item.id === "all" ? drivers.length : drivers.filter((d) => d.roster_status === item.id).length})
          </button>)}
        </div>
        <div className="relative w-full lg:max-w-xs"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone or truck…" className="pl-9" /></div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(290px,0.8fr)]">
        <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
          {filtered.length ? filtered.map((d) => <button key={d.roster_id} type="button" onClick={() => { setSelectedId(d.roster_id); if (d.application_status === "awaiting_fleet_approval") window.setTimeout(() => document.getElementById("driver-review-documents")?.scrollIntoView({ behavior: "smooth", block: "center" }), 80); }} aria-pressed={selected?.roster_id === d.roster_id}
            className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-[#2363d8] ${selected?.roster_id === d.roster_id ? "border-[#2363d8] ring-1 ring-[#2363d8]/20" : "border-slate-200"}`}>
            <div className="flex items-center gap-3"><DriverAvatar driver={d} size="h-12 w-12" /><div className="min-w-0"><p className="truncate font-semibold text-[#1e2f5e]">{d.full_name}</p><p className="text-xs text-slate-500">{d.application_status === "awaiting_fleet_approval" ? "Awaiting your approval" : d.application_status === "active_awaiting_admin_review" ? "Active · Awaiting Admin review" : d.application_status === "rejected_by_fleet" ? "Rejected by your fleet" : d.application_status === "unapproved_by_admin" ? "Unapproved by MoveZW Admin" : d.application_status === "rejected_by_admin" ? "Rejected by MoveZW Admin" : d.application_status === "registration_pending" ? "Registration submitted" : d.application_status === "approved" ? "Approved driver" : "Invitation sent"}</p></div></div>
            <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
              <p className="flex gap-2"><Phone className="h-3.5 w-3.5 shrink-0 text-[#2363d8]" />{d.phone || "Phone not provided"}</p>
              <p className="flex gap-2"><Mail className="h-3.5 w-3.5 shrink-0 text-[#2363d8]" /><span className="truncate">{d.invite_email || "Email not provided"}</span></p>
              <p className="flex gap-2"><Truck className="h-3.5 w-3.5 shrink-0 text-[#2363d8]" />{d.vehicle_label || d.vehicle_type || "No vehicle assigned"}</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold capitalize text-slate-600">{d.roster_status}</span>
              {d.application_status && <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${d.application_status === "approved" ? "bg-emerald-50 text-emerald-700" : d.application_status === "rejected" ? "bg-red-50 text-red-700" : "bg-orange-50 text-orange-700"}`}>{d.application_status.replaceAll("_", " ")}</span>}
              {d.availability_status && <span className="rounded-full bg-blue-50 px-2 py-1 text-[10px] font-semibold capitalize text-blue-700">{d.availability_status}</span>}
            </div>
          </button>) : <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center"><Users className="mx-auto h-8 w-8 text-slate-400" /><p className="mt-3 font-semibold text-[#1e2f5e]">{drivers.length ? "No drivers match your search" : "No drivers registered yet"}</p><p className="mt-1 text-sm text-slate-500">Create a fleet-specific invitation link and share it with the driver.</p></div>}
        </div>
        <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {selected ? <>
            <div className="flex items-center justify-between"><h2 className="font-semibold text-[#1e2f5e]">Driver Details</h2><span className="rounded-full bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-700">{selected.roster_status}</span></div>
            <div className="mt-5 flex flex-col items-center rounded-xl bg-slate-50 p-5 text-center"><DriverAvatar driver={selected} size="h-20 w-20" /><h3 className="mt-3 text-lg font-bold text-[#1e2f5e]">{selected.full_name}</h3><p className="text-xs text-slate-500">{selected.application_status === "awaiting_fleet_approval" ? "Awaiting your approval" : selected.application_status === "active_awaiting_admin_review" ? "Active · Fleet manager approved · Awaiting Admin review" : selected.application_status === "unapproved_by_admin" ? "Unapproved by MoveZW Admin" : selected.application_status === "registration_pending" ? "Registration submitted" : selected.application_status === "approved" ? "Approved MoveZW driver" : selected.application_status?.startsWith("rejected") ? "Application rejected" : "Invitation sent"}</p></div>
            <div className="mt-4 space-y-3 text-sm text-slate-700">
              <p className="flex gap-3"><Phone className="h-4 w-4 text-[#2363d8]" />{selected.phone || "No phone number"}</p>
              <p className="flex gap-3 break-all"><Mail className="h-4 w-4 shrink-0 text-[#2363d8]" />{selected.invite_email || "No email"}</p>
              <p className="flex gap-3"><Truck className="h-4 w-4 text-[#2363d8]" />{selected.vehicle_label || "No truck assigned"}</p>
              <p className="flex gap-3"><MapPin className="h-4 w-4 text-[#2363d8]" />{selected.location_area || "Base area not provided"}</p>
              <p className="flex gap-3"><CheckCircle2 className="h-4 w-4 text-[#2363d8]" />{selected.verification_status === "approved" ? "MoveZW driver profile verified" : "Driver verification not yet approved"}</p>
              {selected.completed_jobs != null && <p className="text-xs text-slate-500">{selected.completed_jobs} completed MoveZW jobs{selected.rating_avg != null ? ` · Rating ${Number(selected.rating_avg).toFixed(1)}` : ""}</p>}
            </div>
            {selected.license_class && <p className="mt-2 text-xs text-slate-500">Licence class: <span className="font-semibold text-slate-700">{selected.license_class}</span></p>}
            <div id="driver-review-documents" className="mt-4 scroll-mt-24 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Driver verification documents</h3>
              <div className="grid grid-cols-2 gap-2">
                {selected.national_id_url ? <Button size="sm" variant="outline" onClick={() => openDriverDocument(selected.national_id_url)}>View National ID</Button> : <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">National ID not uploaded</p>}
                {selected.driver_licence_url ? <Button size="sm" variant="outline" onClick={() => openDriverDocument(selected.driver_licence_url)}>View driver licence</Button> : <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Driver licence not uploaded</p>}
                {selected.profile_picture_url ? <Button size="sm" variant="outline" onClick={() => openDriverDocument(selected.profile_picture_url)}>View profile photo</Button> : <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Profile photo not uploaded</p>}
                {selected.defensive_driving_licence_url && <Button size="sm" variant="outline" onClick={() => openDriverDocument(selected.defensive_driving_licence_url)}>View defensive licence (optional)</Button>}
              </div>
            </div>
            <Button variant="outline" className="mt-5 w-full border-[#1e2f5e] text-[#1e2f5e] hover:bg-blue-50" disabled={!selected.vehicle_id}
              onClick={() => navigate(`/business/tracking?vehicle=${selected.vehicle_id}`)}>Track assigned vehicle <ArrowRight className="ml-2 h-4 w-4" /></Button>
            {selected.application_status === "awaiting_fleet_approval" && (
              <div className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-semibold text-amber-900">Your approval is required</p>
                <p className="text-xs text-amber-800">Review the driver’s submitted identity documents and profile before forwarding the application to MoveZW Admin.</p>
                <div className="grid grid-cols-2 gap-2">
                  <Button size="sm" onClick={() => reviewDriver(selected, true)} disabled={reviewingDriverId === selected.roster_id}>
                    {reviewingDriverId === selected.roster_id ? "Saving…" : "Approve driver"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => reviewDriver(selected, false)} disabled={reviewingDriverId === selected.roster_id}>Reject</Button>
                </div>
              </div>
            )}
            {selected.application_status === "active_awaiting_admin_review" && <p className="mt-4 rounded-xl bg-blue-50 p-3 text-xs font-medium text-blue-800">You approved this driver and the fleet membership is active. MoveZW Admin may review the documents and can unapprove the driver if necessary.</p>}
            {selected.application_status === "invitation_sent" && selected.invite_email && <Button variant="outline" className="mt-2 w-full border-[#2363d8] text-[#2363d8]" onClick={() => resendInvitation(selected)}>Resend driver invitation email</Button>}
            {!selected.linked_user_id && !selected.invited_user_id && !selected.invite_accepted_at
              && ["invitation_sent", "invitation_created"].includes(selected.application_status)
              && <Button variant="destructive" className="mt-2 w-full" disabled={deletingInvitationId === selected.roster_id}
                onClick={() => deleteInvitation(selected)}>
                <Trash2 className="mr-2 h-4 w-4" />{deletingInvitationId === selected.roster_id ? "Deleting invitation…" : "Delete invitation"}
              </Button>}
          </> : <div className="py-10 text-center text-sm text-slate-500"><UserRound className="mx-auto mb-2 h-7 w-7" />Select a driver to view their details.</div>}
        </aside>
      </div>
    </section>
    {showAdd && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowAdd(false); setInviteUrl(""); } }}>
      <section role="dialog" aria-modal="true" aria-labelledby="add-fleet-driver" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between"><h2 id="add-fleet-driver" className="font-semibold text-[#1e2f5e]">Register New Driver</h2><button type="button" onClick={() => { setShowAdd(false); setInviteUrl(""); }} aria-label="Close" className="rounded-md p-1 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <p className="mb-4 text-sm text-slate-600">Create a secure invitation for this fleet. The driver enters their own details and uploads their National ID, driver’s licence, licence class and profile photo. You review and approve the application first; the driver becomes active in your fleet. MoveZW Admin can independently review and unapprove if necessary.</p>
        <div className="mb-4 grid grid-cols-3 gap-2">
          {[
            ["whatsapp", "WhatsApp"],
            ["email", "Email"],
            ["copy", "Copy link"],
          ].map(([value, label]) => <button key={value} type="button" onClick={() => { setInviteChannel(value); setInviteUrl(""); }} aria-pressed={inviteChannel === value}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold ${inviteChannel === value ? "border-[#2363d8] bg-blue-50 text-[#1e2f5e]" : "border-slate-200 text-slate-600"}`}>{label}</button>)}
        </div>
        {inviteChannel === "email" && <div className="mb-4 space-y-1.5"><Label htmlFor="fleet-invite-email">Driver email address</Label><Input id="fleet-invite-email" type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="driver@example.com" /></div>}
        {inviteChannel === "whatsapp" && <div className="mb-4 space-y-1.5"><Label htmlFor="fleet-invite-phone">Driver WhatsApp number</Label><Input id="fleet-invite-phone" type="tel" inputMode="tel" required value={invitePhone} onChange={(e) => setInvitePhone(e.target.value)} placeholder="263771234567" /><p className="text-xs text-slate-500">Include the country code. The invitation opens directly to this number.</p></div>}
        {inviteUrl ? <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <p className="text-xs font-semibold text-emerald-800">Fleet-specific invitation link created</p>
          <p className="mt-1 break-all text-xs text-slate-700">{inviteUrl}</p>
          <Button type="button" variant="outline" className="mt-3 w-full" onClick={async () => { await navigator.clipboard.writeText(inviteUrl); toast({ title: "Invitation link copied" }); }}>Copy invitation link</Button>
        </div> : null}
        <form onSubmit={createInvitation} className="space-y-3">
          <p className="text-xs leading-relaxed text-slate-500">After registration, you review the driver’s documents. Drivers you approve become active in your fleet immediately. MoveZW Admin can review their documents and approve or unapprove them. The driver can receive fleet jobs when online after your approval, unless Admin later unapproves the driver.</p>
          <Button type="submit" disabled={saving || (inviteChannel === "email" && !inviteEmail.trim()) || (inviteChannel === "whatsapp" && !invitePhone.trim())} className="w-full bg-[#1e2f5e] hover:bg-[#263e78]">{saving ? "Creating invitation…" : inviteChannel === "email" ? "Send invitation email" : inviteChannel === "whatsapp" ? "Create WhatsApp invitation" : "Create and copy link"}</Button>
        </form>
      </section>
    </div>}
  </div>;
}
