import React, { useCallback, useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { Mail, ShieldCheck, UserPlus, Users, XCircle } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import PageHeader from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingScreen, ErrorState } from "@/components/shared/Loaders";
import { toast } from "@/components/ui/use-toast";

export default function BusinessTeamAccess() {
  const { user } = useAuth();
  const { business } = useOutletContext();
  const [members, setMembers] = useState([]);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const isOwner = Boolean(business && business.owner_id === user?.id);

  const load = useCallback(async () => {
    if (!business?.id || !isOwner) { setLoading(false); return; }
    setLoading(true);
    setError(false);
    const { data, error: loadError } = await supabase.from("fleet_business_members")
      .select("id, invited_email, status, created_at, accepted_at")
      .eq("business_id", business.id).order("created_at", { ascending: false });
    if (loadError) {
      console.error("Could not load fleet team:", loadError);
      setError(true);
    } else setMembers(data || []);
    setLoading(false);
  }, [business?.id, isOwner]);

  useEffect(() => { load(); }, [load]);

  const invite = async (event) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    setSaving(true);
    const { error: inviteError } = await supabase.rpc("invite_fleet_manager", {
      p_business_id: business.id,
      p_email: normalizedEmail,
    });
    if (inviteError) {
      toast({ title: "Invitation could not be created", description: inviteError.message, variant: "destructive" });
    } else {
      setEmail("");
      toast({ title: "Fleet manager invitation created", description: "The invited person must sign in with this email and accept the invitation." });
      await load();
    }
    setSaving(false);
  };

  const revoke = async (member) => {
    const { error: revokeError } = await supabase.rpc("revoke_fleet_manager", {
      p_business_id: business.id,
      p_member_id: member.id,
    });
    if (revokeError) {
      toast({ title: "Could not revoke access", description: revokeError.message, variant: "destructive" });
    } else {
      toast({ title: "Fleet access revoked" });
      await load();
    }
  };

  if (!business) return <div className="p-6"><LoadingScreen label="Loading fleet workspace…" /></div>;
  if (!isOwner) return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <PageHeader title="Team access" subtitle="Only the fleet owner can invite or remove managers." icon={Users} />
      <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">You have manager access to {business.company_name}. Contact the fleet owner to change team permissions.</p>
    </div>
  );
  if (loading) return <div className="p-4 sm:p-6"><LoadingScreen label="Loading team access…" /></div>;
  if (error) return <div className="p-4 sm:p-6"><ErrorState message="We couldn't load your fleet team." onRetry={load} /></div>;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Team access" subtitle={`Invite trusted people to help manage ${business.company_name}. They keep their existing MoveZW account.`} icon={Users} />
      <form onSubmit={invite} className="space-y-3 rounded-2xl border border-border bg-card p-5">
        <div className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-primary" /><h2 className="font-semibold">Invite a fleet manager</h2></div>
        <p className="text-sm text-muted-foreground">Enter the email address linked to their MoveZW account. They must sign in and accept before getting access.</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-2"><Label htmlFor="manager-email">Manager email</Label><Input id="manager-email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="manager@example.com" /></div>
          <Button type="submit" disabled={saving || !email.trim()}>{saving ? "Sending…" : "Create invitation"}</Button>
        </div>
      </form>
      <section className="space-y-3">
        <h2 className="font-semibold">Fleet managers</h2>
        {!members.length ? <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">No managers have been invited yet.</p> : members.map((member) => (
          <div key={member.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary"><Mail className="h-5 w-5" /></div>
              <div className="min-w-0"><p className="truncate text-sm font-medium">{member.invited_email}</p><p className="text-xs capitalize text-muted-foreground">{member.status}{member.accepted_at ? " · accepted" : ""}</p></div>
            </div>
            <div className="flex items-center gap-2">
              {member.status === "active" && <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><ShieldCheck className="h-4 w-4" />Active</span>}
              {member.status !== "revoked" && <Button type="button" size="sm" variant="outline" onClick={() => revoke(member)}><XCircle className="mr-1 h-4 w-4" />Revoke</Button>}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
