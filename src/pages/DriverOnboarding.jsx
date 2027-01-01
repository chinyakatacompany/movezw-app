import { useDriverProfileRefresh } from '@/hooks/useDriverProfileRefresh';
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import LoadingScreen from "@/components/LoadingScreen";
import { useAuth } from "@/lib/AuthContext";
import { ArrowLeft } from "lucide-react";
import DriverProfileForm from "@/components/DriverProfileForm";

export default function DriverOnboarding() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [existing, setExisting] = useState(null);
  useDriverProfileRefresh(user?.id, setExisting);
  const [loading, setLoading] = useState(true);
  const [fleetInviteMode, setFleetInviteMode] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [email, setEmail] = useState("");

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    (async () => {
      try {
        const authResult = await supabase.auth.getUser();
        const authUser = authResult.data?.user;
        setEmail(authUser?.email || "");

        // The invitation token is carried in trusted Auth metadata so the
        // driver can finish accepting it after confirming their email on
        // another device or browser. Accept it here before checking the
        // invitation state; the acceptance RPC binds the authenticated user
        // to the roster and consumes the one-time token.
        const inviteToken = authUser?.user_metadata?.fleet_invite_token;
        if (inviteToken) {
          const { error: acceptError } = await supabase.rpc("accept_fleet_driver_invitation", {
            p_token: inviteToken,
          });
          if (acceptError) {
            console.error("Could not accept fleet driver invitation:", acceptError);
            if (active) setInviteError(acceptError.message || "This fleet invitation could not be verified. Ask your fleet manager for a new link.");
            return;
          } else {
            const { error: metadataError } = await supabase.auth.updateUser({
              data: { ...(authUser.user_metadata || {}), fleet_invite_token: null },
            });
            if (metadataError) console.error("Could not clear the consumed invitation token:", metadataError);
          }
        }

        const [inviteResult, profileResult] = await Promise.all([
          supabase.rpc("is_my_fleet_driver_invitation"),
          supabase.from("driver_profiles").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1),
        ]);
        if (!active) return;
        if (inviteResult.error) console.error("Could not check fleet invitation:", inviteResult.error);
        setFleetInviteMode(Boolean(inviteResult.data));
        if (profileResult.error) console.error("Failed to load driver profile:", profileResult.error);
        setExisting(profileResult.data?.[0] || null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (existing?.verification_status === "approved" && !new URLSearchParams(window.location.search).has("edit")) navigate("/driver/profile", { replace: true });
  }, [existing?.verification_status, navigate]);

  if (loading) {
    return <LoadingScreen />;
  }

  if (inviteError) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h1 className="text-lg font-semibold text-amber-950">We couldn’t verify this fleet invitation</h1>
          <p className="mt-2 text-sm text-amber-900">{inviteError}</p>
          <p className="mt-2 text-sm text-amber-900">No fleet driver registration has been completed. Contact your fleet manager for a fresh invitation if this link has expired or was sent to another person.</p>
          <button type="button" onClick={() => navigate("/login?role=driver")} className="mt-4 rounded-xl bg-[#1e2f5e] px-4 py-2.5 text-sm font-semibold text-white">
            Return to Driver login
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 pb-8">
      <button onClick={() => navigate("/driver")} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-4">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      <h1 className="text-2xl font-bold tracking-tight mb-1">{existing ? "Edit driver profile" : "Become a driver"}</h1>
      <p className="text-sm text-muted-foreground mb-6">{fleetInviteMode ? "Complete your personal details and submit your identity documents. Your fleet manager will assign a vehicle after approval." : "Upload your documents to start receiving transport jobs."}</p>

      <DriverProfileForm
        userId={user.id}
        prefill={{ full_name: user.full_name, phone: user.phone }}
        existing={existing}
        fleetInviteMode={fleetInviteMode}
        email={email}
        onSaved={() => navigate("/driver")}
      />
    </div>
  );
}
