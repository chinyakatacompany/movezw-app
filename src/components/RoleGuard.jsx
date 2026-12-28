import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/api/supabaseClient";
import { useEffect, useState } from "react";
import LoadingScreen from "@/components/LoadingScreen";
import AdminPinGate from "@/components/AdminPinGate";

// Restrict each route to its account role. Fleet owners also need an approved
// business record before entering the fleet portal.
export default function RoleGuard({ allow, children, requireActiveBusiness = false, requireNoBusiness = false }) {
  const { user, authChecked } = useAuth();
  const [hasProfile, setHasProfile] = useState(null);
  const [hasBusiness, setHasBusiness] = useState(null);
  const [hasFleetMembership, setHasFleetMembership] = useState(false);
  const [businessChecked, setBusinessChecked] = useState(false);
  const [checking, setChecking] = useState(allow.includes("driver") || allow.includes("fleet_owner"));

  useEffect(() => {
    if (!user?.id || !authChecked) {
      if (allow.includes("driver") || allow.includes("fleet_owner")) setChecking(false);
      setBusinessChecked(false);
      return;
    }

    let active = true;
    const tasks = [];
    setHasBusiness(null);
    setHasFleetMembership(false);

    if (allow.includes("driver")) {
      tasks.push(
        supabase.from("driver_profiles").select("*").eq("user_id", user.id)
          .order("created_at", { ascending: false }).limit(1)
          .then(({ data, error }) => {
            if (error) console.error("Failed to load driver profile:", error);
            if (active) setHasProfile(data?.[0] || null);
          })
      );
    }

    if (user.role === "fleet_owner") {
      setBusinessChecked(false);
      tasks.push(
        supabase.from("businesses").select("id, status, created_at").eq("owner_id", user.id)
          .order("created_at", { ascending: false }).limit(1)
          .then(({ data, error }) => {
            if (error) console.error("Failed to load fleet application:", error);
            if (active) setHasBusiness(data?.[0] || null);
          })
          .finally(() => active && setBusinessChecked(true))
      );
    }

    if (allow.includes("fleet_owner") && user.role !== "fleet_owner") {
      tasks.push(
        supabase.rpc("my_fleet_businesses").then(({ data, error }) => {
          if (error) {
            // The membership migration is deliberately staged separately.
            // Until it is installed, ordinary driver/customer access is unchanged.
            if (error.code !== "PGRST202" && error.code !== "42883") {
              console.error("Failed to check fleet membership:", error);
            }
            if (active) setHasFleetMembership(false);
            return;
          }
          const activeBusiness = (data || []).find((business) => business.status === "active");
          if (active) {
            setHasBusiness(activeBusiness || null);
            setHasFleetMembership(Boolean(activeBusiness));
          }
        })
      );
    }

    Promise.all(tasks).finally(() => active && setChecking(false));
    return () => { active = false; };
  }, [user?.id, user?.role, authChecked, allow]);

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
  const isFleetOwner = user.role === "fleet_owner";

  if (allow.includes("fleet_owner") && hasFleetMembership && hasBusiness?.status === "active") return children;

  if (isFleetOwner) {
    if (!businessChecked) return <LoadingScreen />;
    if (requireNoBusiness && hasBusiness) {
      return <Navigate to={hasBusiness.status === "active" ? "/business" : "/business/pending"} replace />;
    }
    if (!allow.includes("fleet_owner")) {
      const destination = !hasBusiness
        ? "/business/onboarding"
        : hasBusiness.status === "active"
          ? "/business"
          : "/business/pending";
      return <Navigate to={destination} replace />;
    }
    if (requireActiveBusiness) {
      if (!hasBusiness) return <Navigate to="/business/onboarding" replace />;
      if (hasBusiness.status !== "active") return <Navigate to="/business/pending" replace />;
    }
    return children;
  }

  if (allow.includes("driver") && isDriver) return children;

  if (allow.includes("customer") && !isDriver && user.role !== "admin") return children;

  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (isDriver) return <Navigate to="/driver" replace />;
  if (signupRole === "driver") return <Navigate to="/driver/onboarding" replace />;
  return <Navigate to="/customer" replace />;
}
