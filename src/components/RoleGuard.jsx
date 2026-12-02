import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/api/supabaseClient";
import { useEffect, useState } from "react";
import LoadingScreen from "@/components/LoadingScreen";
import AdminPinGate from "@/components/AdminPinGate";

// Guards a route so only the given role(s) may access it.
// For drivers, also checks whether a DriverProfile exists (or onboarding is pending).
// For businesses, checks whether a Business account exists for the user.
export default function RoleGuard({ allow, children }) {
  const { user, authChecked } = useAuth();
  const [hasProfile, setHasProfile] = useState(null);
  const [hasBusiness, setHasBusiness] = useState(null);
  const [checking, setChecking] = useState(allow.includes("driver") || allow.includes("business"));

  useEffect(() => {
    if (!user?.id || !authChecked) {
      if (allow.includes("driver") || allow.includes("business")) setChecking(false);
      return;
    }
    let active = true;
    const tasks = [];
    if (allow.includes("driver")) {
      tasks.push(supabase.from("driver_profiles").select("*").eq("user_id", user.id)
        .order("created_at", { ascending: false }).limit(1)
        .then(({ data, error }) => {
          if (error) console.error("Failed to load driver profile:", error);
          if (active) setHasProfile(data?.[0] || null);
        }));
    }
    if (allow.includes("business")) {
      tasks.push(supabase.from("businesses").select("*").eq("owner_id", user.id)
        .order("created_at", { ascending: false }).limit(1)
        .then(({ data, error }) => {
          if (error) console.error("Failed to load business account:", error);
          if (active) setHasBusiness(data?.[0] || null);
        }));
    }
    Promise.all(tasks).finally(() => active && setChecking(false));
    return () => { active = false; };
  }, [user?.id, authChecked, allow]);

  if (!authChecked || checking) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;

  // Every admin route is gated by a server-verified PIN in addition to Supabase Auth.
  if (allow.includes("admin") && user.role === "admin") {
    return <AdminPinGate>{children}</AdminPinGate>;
  }

  const signupRole = sessionStorage.getItem("movzw_signup_user_id") === user.id
    ? sessionStorage.getItem("movzw_signup_role")
    : null;

  const isDriver = allow.includes("driver") && (user.role === "driver" || hasProfile || signupRole === "driver");
  if (allow.includes("driver") && isDriver) return children;

  const isBusiness = allow.includes("business") && (hasBusiness || signupRole === "business");
  if (allow.includes("business") && isBusiness) return children;

  if (allow.includes("customer") && !isDriver && !isBusiness && user.role !== "admin") return children;

  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (isBusiness || signupRole === "business") return <Navigate to="/business" replace />;
  if (isDriver) return <Navigate to="/driver" replace />;
  if (signupRole === "driver") return <Navigate to="/driver/onboarding" replace />;
  return <Navigate to="/customer" replace />;
}
