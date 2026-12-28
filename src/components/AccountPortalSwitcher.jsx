import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";

const PORTALS = [
  { value: "customer", label: "Customer", path: "/customer" },
  { value: "driver", label: "Driver", path: "/driver" },
  { value: "fleet_owner", label: "Fleet Management", path: "/business" },
];

export default function AccountPortalSwitcher() {
  const { user, setActiveRole } = useAuth();
  const navigate = useNavigate();
  const roles = Array.isArray(user?.account_roles) ? user.account_roles : [user?.role];

  if (!user || user.role === "admin") return null;
  const availablePortals = PORTALS.filter((portal) => roles.includes(portal.value));

  const handleChange = (event) => {
    const nextRole = event.target.value;
    const portal = PORTALS.find((item) => item.value === nextRole);
    if (!portal || !roles.includes(nextRole)) return;
    setActiveRole(nextRole);
    navigate(portal.path, { replace: true });
  };

  return (
    <div className="flex items-center gap-2">
      {availablePortals.length > 1 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="hidden sm:inline">Portal</span>
          <select
            aria-label="Switch MoveZW account portal"
            value={user.role}
            onChange={handleChange}
            className="max-w-[150px] rounded-lg border border-border bg-background px-2 py-2 text-xs font-semibold text-foreground"
          >
            {availablePortals.map((portal) => (
              <option key={portal.value} value={portal.value}>{portal.label}</option>
            ))}
          </select>
        </label>
      )}
      <Link to="/register" className="whitespace-nowrap text-xs font-semibold text-primary hover:underline">
        Add account
      </Link>
    </div>
  );
}
