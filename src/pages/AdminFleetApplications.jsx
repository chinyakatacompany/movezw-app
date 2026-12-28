import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Check, ExternalLink, X, MessageSquare, Send, RefreshCw, ShieldCheck, ShieldAlert, Camera, IdCard } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import PageHeader from "@/components/shared/PageHeader";
import { ErrorState, LoadingScreen } from "@/components/shared/Loaders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/use-toast";
import { formatDate } from "@/lib/movezw";
import { cn } from "@/lib/utils";

const FILTERS = [
  { value: "pending", label: "Pending" },
  { value: "active", label: "Confirmed" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All fleet managers" },
];

export default function AdminFleetApplications() {
  const [applications, setApplications] = useState([]);
  const [notes, setNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const [filter, setFilter] = useState("pending");
  const [messageTarget, setMessageTarget] = useState(null);
  const [message, setMessage] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [verifyingId, setVerifyingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    const { data, error: queryError } = await supabase
      .from("businesses")
      .select("id, owner_id, owner_name, company_name, industry, contact_email, contact_phone, address, tax_id, national_id_path, profile_photo_path, registration_doc_path, documents_verified_at, created_at, status, review_note, reviewed_at")
      .order("created_at", { ascending: false })
      .limit(300);
    if (queryError) {
      console.error("Could not load fleet managers:", queryError);
      setError(true);
    } else {
      setApplications(data || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const visibleApplications = useMemo(() => (
    filter === "all" ? applications : applications.filter((item) => item.status === filter)
  ), [applications, filter]);

  const counts = useMemo(() => ({
    pending: applications.filter((item) => item.status === "pending").length,
    active: applications.filter((item) => item.status === "active").length,
    rejected: applications.filter((item) => item.status === "rejected").length,
  }), [applications]);

  const review = async (application, approve) => {
    setSavingId(application.id);
    const { data, error: reviewError } = await supabase.rpc("review_fleet_business", {
      p_business_id: application.id,
      p_approve: approve,
      p_review_note: notes[application.id] || null,
    });
    if (reviewError) {
      toast({ title: "Could not review fleet application", description: reviewError.message, variant: "destructive" });
    } else {
      setApplications((current) => current.map((item) => item.id === application.id
        ? { ...item, status: data?.status || (approve ? "active" : "rejected"), review_note: notes[application.id] || null, reviewed_at: new Date().toISOString() }
        : item));
      toast({ title: approve ? "Fleet manager confirmed" : "Fleet manager rejected", description: "The applicant has been notified." });
    }
    setSavingId(null);
  };

  const verifyDocuments = async (application) => {
    setVerifyingId(application.id);
    const { error: verifyError } = await supabase.rpc("verify_fleet_business_documents", { p_business_id: application.id });
    if (verifyError) {
      toast({ title: "Documents could not be verified", description: verifyError.message, variant: "destructive" });
    } else {
      setApplications((current) => current.map((item) => item.id === application.id
        ? { ...item, documents_verified_at: new Date().toISOString() } : item));
      toast({ title: "Fleet documents verified", description: "The fleet manager can no longer be revoked through the pending-document review action." });
    }
    setVerifyingId(null);
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    if (!messageTarget || !message.trim() || sendingMessage) return;
    setSendingMessage(true);
    const { error: sendError } = await supabase.rpc("send_fleet_manager_message", {
      p_business_id: messageTarget.id,
      p_message: message.trim(),
    });
    if (sendError) {
      toast({ title: "Message could not be sent", description: sendError.message, variant: "destructive" });
    } else {
      toast({ title: "Message sent", description: `Your message was sent to ${messageTarget.owner_name || messageTarget.company_name}.` });
      setMessageTarget(null);
      setMessage("");
    }
    setSendingMessage(false);
  };

  const openDocument = async (path) => {
    const { data, error: linkError } = await supabase.storage
      .from("verification-docs")
      .createSignedUrl(path, 300);
    if (linkError) {
      toast({ title: "Could not open document", description: linkError.message, variant: "destructive" });
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  if (loading) return <div className="p-4 sm:p-6"><LoadingScreen label="Loading fleet managers…" /></div>;
  if (error) return <div className="p-4 sm:p-6"><ErrorState message="We couldn't load fleet manager applications." onRetry={load} /></div>;

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      <PageHeader title="Fleet managers" subtitle="Review identity documents, confirm applicants, verify documents, revoke unverified access, and message fleet managers." icon={Building2} />
      <div className="grid grid-cols-3 gap-3">
        <Summary label="Pending" value={counts.pending} />
        <Summary label="Confirmed" value={counts.active} />
        <Summary label="Rejected" value={counts.rejected} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map((item) => (
            <button key={item.value} type="button" onClick={() => setFilter(item.value)}
              className={cn("whitespace-nowrap rounded-full border px-3 py-2 text-xs font-semibold transition-colors",
                filter === item.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:bg-muted")}>
              {item.label}{item.value !== "all" && <span className="ml-1.5 opacity-75">{counts[item.value]}</span>}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={load}><RefreshCw className="mr-2 h-3.5 w-3.5" />Refresh</Button>
      </div>

      {!visibleApplications.length ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-muted-foreground">
          {filter === "pending" ? "There are no pending fleet manager applications." : "No fleet managers found in this category."}
        </div>
      ) : visibleApplications.map((application) => (
        <article key={application.id} className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold">{application.company_name || "Unnamed fleet"}</h2>
                <StatusPill status={application.status} />
              </div>
              <p className="text-sm text-muted-foreground">{application.industry || "Fleet Management"} · Submitted {formatDate(application.created_at)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {application.national_id_path && <Button variant="outline" size="sm" onClick={() => openDocument(application.national_id_path)}><IdCard className="mr-1 h-3.5 w-3.5" />National ID <ExternalLink className="ml-2 h-3.5 w-3.5" /></Button>}
              {application.profile_photo_path && <Button variant="outline" size="sm" onClick={() => openDocument(application.profile_photo_path)}><Camera className="mr-1 h-3.5 w-3.5" />Selfie <ExternalLink className="ml-2 h-3.5 w-3.5" /></Button>}
              {application.registration_doc_path && <Button variant="outline" size="sm" onClick={() => openDocument(application.registration_doc_path)}>Registration document <ExternalLink className="ml-2 h-3.5 w-3.5" /></Button>}
            </div>
          </div>
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <p><span className="text-muted-foreground">Owner:</span> {application.owner_name || "Not provided"}</p>
            <p><span className="text-muted-foreground">Email:</span> {application.contact_email || "Not provided"}</p>
            <p><span className="text-muted-foreground">Phone:</span> {application.contact_phone || "Not provided"}</p>
            <p><span className="text-muted-foreground">Address:</span> {application.address || "Not provided"}</p>
            <p><span className="text-muted-foreground">Registration ID:</span> {application.tax_id || "Not provided"}</p>
            <p><span className="text-muted-foreground">Account owner ID:</span> <span className="font-mono text-xs">{application.owner_id || "Not linked"}</span></p>
          </div>

          {application.status === "pending" ? (
            <>
              <div className="space-y-2">
                <Label htmlFor={`review-note-${application.id}`}>Decision note (optional)</Label>
                <Input id={`review-note-${application.id}`} maxLength={1000} value={notes[application.id] || ""} placeholder="Explain any missing information or conditions" onChange={(event) => setNotes((current) => ({ ...current, [application.id]: event.target.value }))} />
                <p className="text-xs text-muted-foreground">This note will be included in the applicant's decision notification.</p>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => setMessageTarget(application)}><MessageSquare className="mr-2 h-4 w-4" />Message applicant</Button>
                <Button variant="outline" onClick={() => review(application, false)} disabled={savingId === application.id}><X className="mr-2 h-4 w-4" />Reject</Button>
                <Button onClick={() => review(application, true)} disabled={savingId === application.id}><Check className="mr-2 h-4 w-4" />Confirm fleet manager</Button>
              </div>
            </>
          ) : (
            <div className="space-y-3 border-t border-border pt-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">Reviewed {application.reviewed_at ? formatDate(application.reviewed_at) : ""}</p>
                  {application.review_note && <p className="mt-1 text-sm text-muted-foreground">Admin note: {application.review_note}</p>}
                  {application.status === "active" && (
                    <p className={cn("mt-1 flex items-center gap-1 text-xs font-medium", application.documents_verified_at ? "text-emerald-700" : "text-amber-700")}>
                      {application.documents_verified_at ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                      {application.documents_verified_at ? "Identity and company documents verified" : "Approved — documents still awaiting verification"}
                    </p>
                  )}
                </div>
                <Button variant="outline" size="sm" onClick={() => setMessageTarget(application)}><MessageSquare className="mr-2 h-4 w-4" />Send message</Button>
              </div>
              {application.status === "active" && !application.documents_verified_at && (
                <>
                  <div className="space-y-2">
                    <Label htmlFor={`revoke-note-${application.id}`}>Verification / revocation note (optional)</Label>
                    <Input id={`revoke-note-${application.id}`} maxLength={1000} value={notes[application.id] || ""} placeholder="Explain missing or unclear documents" onChange={(event) => setNotes((current) => ({ ...current, [application.id]: event.target.value }))} />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" onClick={() => review(application, false)} disabled={savingId === application.id}>
                    <ShieldAlert className="mr-2 h-4 w-4" />Revoke access
                  </Button>
                  <Button onClick={() => verifyDocuments(application)} disabled={verifyingId === application.id}>
                    <ShieldCheck className="mr-2 h-4 w-4" />{verifyingId === application.id ? "Verifying…" : "Mark documents verified"}
                  </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </article>
      ))}

      {messageTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !sendingMessage) setMessageTarget(null); }}>
          <form onSubmit={sendMessage} className="w-full max-w-lg space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div>
              <h2 className="text-lg font-semibold">Message fleet manager</h2>
              <p className="mt-1 text-sm text-muted-foreground">{messageTarget.owner_name || messageTarget.company_name} · {messageTarget.contact_email || "No email on file"}</p>
            </div>
            <Label htmlFor="fleet-manager-message">Message</Label>
            <textarea id="fleet-manager-message" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} rows={5} required placeholder="Write a message to this fleet manager…" className="w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring" />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">{message.length}/2000 characters · Delivered to their MoveZW notifications</span>
              <div className="flex gap-2">
                <Button type="button" variant="outline" disabled={sendingMessage} onClick={() => { setMessageTarget(null); setMessage(""); }}>Cancel</Button>
                <Button type="submit" disabled={sendingMessage || !message.trim()}><Send className="mr-2 h-4 w-4" />{sendingMessage ? "Sending…" : "Send message"}</Button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function Summary({ label, value }) {
  return <div className="rounded-xl border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums">{value}</p></div>;
}

function StatusPill({ status }) {
  const styles = status === "active" ? "bg-emerald-50 text-emerald-700" : status === "rejected" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700";
  const label = status === "active" ? "Confirmed" : status === "rejected" ? "Rejected" : status || "Pending";
  return <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold capitalize", styles)}>{label}</span>;
}
