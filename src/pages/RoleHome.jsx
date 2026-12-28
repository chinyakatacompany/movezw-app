import React, { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/api/supabaseClient";
import LoadingScreen from "@/components/LoadingScreen";

export default function RoleHome() {
  const { user, authChecked } = useAuth();
  const [profile, setProfile] = useState(null);
  const [business, setBusiness] = useState(null);
  const [memberBusiness, setMemberBusiness] = useState(null);
  const [hasInvitation, setHasInvitation] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    async function check() {
      if (!user?.id) { setChecking(false); return; }
      if (user.role === "admin") { setChecking(false); return; }
      try {
        const [{ data: profiles, error: profileErr }, { data: businesses, error: businessErr }, membershipResult, invitationResult] = await Promise.all([
          supabase.from("driver_profiles").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1),
          supabase.from("businesses").select("id, status, created_at").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(1),
          user.role === "fleet_owner" ? Promise.resolve({ data: [] }) : supabase.rpc("my_fleet_businesses"),
          user.role === "fleet_owner" ? Promise.resolve({ data: [] }) : supabase.rpc("my_fleet_manager_invitations"),
        ]);
        if (profileErr) console.error("Failed to load driver profile:", profileErr);
        if (businessErr) console.error("Failed to load fleet application:", businessErr);
        if (membershipResult.error && !["PGRST202", "42883"].includes(membershipResult.error.code)) console.error("Failed to load fleet memberships:", membershipResult.error);
        if (!active) return;
        setProfile(profiles?.[0] || null);
        setBusiness(businesses?.[0] || null);
        setMemberBusiness((membershipResult.data || []).find((item) => item.status === "active") || null);
        setHasInvitation(Boolean((invitationResult.data || []).length));
      } catch (_) {}
      if (active) setChecking(false);
    }
    if (authChecked) check();
    return () => { active = false; };
  }, [user?.id, user?.role, authChecked]);

  if (!authChecked || checking) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (memberBusiness) return <Navigate to="/business" replace />;
  if (hasInvitation) return <Navigate to="/business/invitations" replace />;

  if (user.role === "fleet_owner") {
    if (!business) return <Navigate to="/business/onboarding" replace />;
    if (business.status === "active") return <Navigate to="/business" replace />;
    return <Navigate to="/business/pending" replace />;
  }

  // Only trust the driver hint when it is tagged to this exact Auth account.
  const signupRole = sessionStorage.getItem("movzw_signup_user_id") === user.id
    ? sessionStorage.getItem("movzw_signup_role")
    : null;

  if (profile) return <Navigate to="/driver" replace />;
  if (user.role === "driver" || signupRole === "driver") return <Navigate to="/driver/onboarding" replace />;

  return <Navigate to="/customer" replace />;
}
