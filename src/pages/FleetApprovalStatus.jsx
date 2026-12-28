import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Clock3, ShieldCheck, ShieldAlert } from "lucide-react";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import LoadingScreen from "@/components/LoadingScreen";

export default function FleetApprovalStatus() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [business, setBusiness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadApplication = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setError("");
    const { data, error: queryError } = await supabase
      .from("businesses")
      .select("id, company_name, status, created_at, review_note, reviewed_at")
      .eq("owner_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1);

    if (queryError) {
      setError("We could not check your fleet application. Please try again.");
      setLoading(false);
      return;
    }

    const application = data?.[0] || null;
    setBusiness(application);
    setLoading(false);

    if (!application) navigate("/business/onboarding", { replace: true });
    else if (application.status === "active") navigate("/business", { replace: true });
  }, [user?.id, navigate]);

  useEffect(() => {
    loadApplication();
  }, [loadApplication]);

  if (loading) return <LoadingScreen />;

  const suspended = business?.status === "suspended";
  const rejected = business?.status === "rejected";

  return (
    <main className="min-h-screen bg-muted/40 flex items-center justify-center p-4">
      <section className="w-full max-w-xl rounded-2xl border border-border bg-card p-7 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          {suspended ? <ShieldAlert className="h-7 w-7" /> : <Clock3 className="h-7 w-7" />}
        </div>
        <h1 className="text-xl font-bold tracking-tight">
          {suspended ? "Fleet access suspended" : rejected ? "Fleet application needs attention" : "Fleet application under review"}
        </h1>
        {business?.company_name && (
          <p className="mt-1 text-sm font-medium text-muted-foreground">{business.company_name}</p>
        )}
        <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">
          {suspended
            ? "Your fleet account is currently suspended. Please contact MoveZW support for assistance."
            : rejected
              ? "Your Fleet Management application was not approved. Read the administrator's message below, then edit your submitted details and resubmit the application."
              : "Your fleet details have been submitted. You will receive access to Fleet Management once an administrator has reviewed and approved your application."}
        </p>
        {rejected && business?.review_note && (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-left text-sm text-amber-950">
            <p className="font-semibold">Message from MoveZW Admin</p>
            <p className="mt-1 whitespace-pre-wrap">{business.review_note}</p>
          </div>
        )}
        {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
        <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
          {rejected && <Button type="button" onClick={() => navigate("/business/onboarding")}>
            Edit and resubmit details
          </Button>}
          <Button type="button" onClick={loadApplication} disabled={loading}>
            Check application status
          </Button>
          <Button type="button" variant="outline" onClick={() => navigate("/landing")}>
            Return to MoveZW
          </Button>
        </div>
        <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5" /> {rejected ? "Your fleet account remains restricted until the application is resolved." : "Your fleet account remains restricted until approval."}
        </p>
      </section>
    </main>
  );
}
