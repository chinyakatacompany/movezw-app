import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, CheckCircle2, Mail } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import PageHeader from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { LoadingScreen } from "@/components/shared/Loaders";
import { toast } from "@/components/ui/use-toast";

export default function FleetManagerInvitations() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_fleet_manager_invitations");
    if (error) {
      console.error("Could not load fleet manager invitations:", error);
      setInvitations([]);
    } else setInvitations(data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const accept = async () => {
    setAccepting(true);
    const { data, error } = await supabase.rpc("accept_fleet_manager_invitation");
    if (error) {
      toast({ title: "Could not accept invitation", description: error.message, variant: "destructive" });
    } else if (!data) {
      toast({ title: "No pending invitation found", description: "Sign in using the email address the fleet owner invited." });
    } else {
      toast({ title: "Fleet manager access activated" });
      navigate("/business", { replace: true });
    }
    setAccepting(false);
  };

  if (loading) return <div className="p-6"><LoadingScreen label="Checking fleet invitations…" /></div>;

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <PageHeader title="Fleet invitations" subtitle={`Signed in as ${user?.email || "your MoveZW account"}.`} icon={Mail} />
      {!invitations.length ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-center">
          <Building2 className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <h2 className="font-semibold">No pending fleet invitations</h2>
          <p className="mt-1 text-sm text-muted-foreground">When a fleet owner invites this email address, the invitation will appear here.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {invitations.map((invitation) => (
            <div key={invitation.invitation_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
              <div><p className="font-semibold">{invitation.company_name}</p><p className="text-sm text-muted-foreground">{invitation.invited_email}</p></div>
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="h-4 w-4" />Invitation ready</span>
            </div>
          ))}
          <Button onClick={accept} disabled={accepting}>{accepting ? "Accepting…" : "Accept invitation"}</Button>
        </div>
      )}
    </div>
  );
}
