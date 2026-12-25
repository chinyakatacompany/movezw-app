import React, { useCallback, useEffect, useState } from "react";
import { Building2, Check, ExternalLink, X } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import PageHeader from "@/components/shared/PageHeader";
import { ErrorState, LoadingScreen } from "@/components/shared/Loaders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/use-toast";
import { formatDate } from "@/lib/movezw";

export default function AdminFleetApplications() {
  const [applications, setApplications] = useState([]);
  const [notes, setNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [savingId, setSavingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    const { data, error: queryError } = await supabase
      .from("businesses")
      .select("id, owner_id, owner_name, company_name, industry, contact_email, contact_phone, address, tax_id, national_id_path, registration_doc_path, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    if (queryError) {
      console.error("Could not load fleet applications:", queryError);
      setError(true);
    } else {
      setApplications(data || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const review = async (application, approve) => {
    setSavingId(application.id);
    const { error: reviewError } = await supabase.rpc("review_fleet_business", {
      p_business_id: application.id,
      p_approve: approve,
      p_review_note: notes[application.id] || null,
    });
    if (reviewError) {
      toast({ title: "Could not review fleet application", description: reviewError.message, variant: "destructive" });
    } else {
      setApplications((current) => current.filter((item) => item.id !== application.id));
      toast({ title: approve ? "Fleet application approved" : "Fleet application rejected" });
    }
    setSavingId(null);
  };

  const openDocument = async (path) => {
    const { data, error: linkError } = await supabase.storage
      .from("fleet-verification-docs")
      .createSignedUrl(path, 300);
    if (linkError) {
      toast({ title: "Could not open document", description: linkError.message, variant: "destructive" });
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  if (loading) return <div className="p-4 sm:p-6"><LoadingScreen label="Loading fleet applications…" /></div>;
  if (error) return <div className="p-4 sm:p-6"><ErrorState message="We couldn't load pending fleet applications." onRetry={load} /></div>;

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      <PageHeader title="Fleet applications" subtitle="Review and approve Fleet Management accounts." icon={Building2} />
      {!applications.length ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-muted-foreground">There are no pending fleet applications.</div>
      ) : applications.map((application) => (
        <article key={application.id} className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">{application.company_name}</h2>
              <p className="text-sm text-muted-foreground">{application.industry} · Submitted {formatDate(application.created_at)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {application.national_id_path && <Button variant="outline" size="sm" onClick={() => openDocument(application.national_id_path)}>National ID <ExternalLink className="ml-2 h-3.5 w-3.5" /></Button>}
              {application.registration_doc_path && <Button variant="outline" size="sm" onClick={() => openDocument(application.registration_doc_path)}>Registration document <ExternalLink className="ml-2 h-3.5 w-3.5" /></Button>}
            </div>
          </div>
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <p><span className="text-muted-foreground">Owner:</span> {application.owner_name || "Not provided"}</p>
            <p><span className="text-muted-foreground">Email:</span> {application.contact_email}</p>
            <p><span className="text-muted-foreground">Phone:</span> {application.contact_phone || "Not provided"}</p>
            <p><span className="text-muted-foreground">Address:</span> {application.address || "Not provided"}</p>
            <p><span className="text-muted-foreground">Registration ID:</span> {application.tax_id || "Not provided"}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`note-${application.id}`}>Review note (optional)</Label>
            <Input id={`note-${application.id}`} value={notes[application.id] || ""} onChange={(event) => setNotes((current) => ({ ...current, [application.id]: event.target.value }))} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => review(application, false)} disabled={savingId === application.id}><X className="mr-2 h-4 w-4" />Reject</Button>
            <Button onClick={() => review(application, true)} disabled={savingId === application.id}><Check className="mr-2 h-4 w-4" />Approve fleet</Button>
          </div>
        </article>
      ))}
    </div>
  );
}
