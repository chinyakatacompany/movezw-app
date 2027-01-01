import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";

export default function AccountPortalSwitcher() {
  const { user, setActiveRole } = useAuth();
  const navigate = useNavigate();
  const roles = Array.isArray(user?.account_roles) ? user.account_roles : [user?.role];
  const [group, setGroup] = useState(roles.includes(user?.role) && user?.role === "fleet_owner" ? "fleet" : roles.includes(user?.role) && user?.role === "driver" ? "fleet" : "customer");
  const [fleetRole, setFleetRole] = useState(user?.role === "fleet_owner" ? "manager" : "driver");

  if (!user || user.role === "admin") return null;
  const hasDriver = roles.includes("driver");
  // A driver session must never expose the Manager portal. Managers can still\n  // switch to Driver when they have both memberships, but entering Manager\n  // requires signing in through the Fleet → Manager login choice.\n  const hasManager = user.role === "fleet_owner" && roles.includes("fleet_owner");
  const fleetAvailable = hasDriver || hasManager;

  const handleGroup = (event) => {
    const next = event.target.value;
    setGroup(next);
    if (next === "customer") {
      if (roles.includes("customer")) {
        setActiveRole("customer");
        navigate("/customer", { replace: true });
      }
      return;
    }
    const nextFleetRole = user?.role === "fleet_owner" || !hasDriver ? "manager" : "driver";
    setFleetRole(nextFleetRole);
    const role = nextFleetRole === "manager" ? "fleet_owner" : "driver";
    if (roles.includes(role)) {
      setActiveRole(role);
      navigate(nextFleetRole === "manager" ? "/business" : "/driver", { replace: true });
    }
  };

  const handleFleetRole = (event) => {
    const next = event.target.value;
    setFleetRole(next);
    const role = next === "manager" ? "fleet_owner" : "driver";
    if (!roles.includes(role)) return;
    setActiveRole(role);
    navigate(next === "manager" ? "/business" : "/driver", { replace: true });
  };

  return (
    <div className="flex items-center gap-2">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="hidden sm:inline">Portal</span>
        <select aria-label="Switch MoveZW portal" value={group} onChange={handleGroup}
          className="max-w-[150px] rounded-lg border border-border bg-background px-2 py-2 text-xs font-semibold text-foreground">
          {roles.includes("customer") && <option value="customer">Customer</option>}
          {fleetAvailable && <option value="fleet">Fleet</option>}
        </select>
      </label>
      {group === "fleet" && fleetAvailable && (
        <select aria-label="Choose Fleet portal" value={fleetRole} onChange={handleFleetRole}
          className="max-w-[150px] rounded-lg border border-border bg-background px-2 py-2 text-xs font-semibold text-foreground">
          {hasDriver && <option value="driver">Driver</option>}
          {hasManager && <option value="manager">Manager</option>}
        </select>
      )}
    </div>
  );
}
