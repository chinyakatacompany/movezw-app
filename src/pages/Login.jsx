import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Mail, Lock, Loader2, User, Phone, ShoppingBag, Truck, Building2, Check, Eye, EyeOff } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";
import { cn, getErrorMessage } from "@/lib/utils";
import { useDocumentMeta } from "@/lib/useDocumentMeta";

const LOGIN_ROLE_STORAGE_KEY = "movezw_login_role";
const isLoginRole = (value) => ["customer", "driver", "fleet_owner"].includes(value);

export default function Login() {
  useDocumentMeta("Log In | MoveZW", "Log in to your MoveZW account to book transport, drive, or manage your fleet.");
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const emailConfirmed = searchParams.get("confirmed") === "1";
  const fleetInviteToken = searchParams.get("fleet_invite")?.trim() || "";
  const [inviteTermsAccepted, setInviteTermsAccepted] = useState(false);
  const [accountType, setAccountType] = useState(() => {
    const requestedRole = searchParams.get("role");
    if (isLoginRole(requestedRole)) {
      localStorage.setItem(LOGIN_ROLE_STORAGE_KEY, requestedRole);
      return requestedRole;
    }

    const savedRole = localStorage.getItem(LOGIN_ROLE_STORAGE_KEY);
    return isLoginRole(savedRole) ? savedRole : "customer";
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [customerEmailLogin, setCustomerEmailLogin] = useState(false);
  const [fleetChoiceSelected, setFleetChoiceSelected] = useState(() => ["driver", "fleet_owner"].includes(searchParams.get("role")) || ["driver", "fleet_owner"].includes(localStorage.getItem(LOGIN_ROLE_STORAGE_KEY)));
  const [fleetMenuOpen, setFleetMenuOpen] = useState(false);

  const selectAccountType = (role) => {
    if (!isLoginRole(role)) return;
    localStorage.setItem(LOGIN_ROLE_STORAGE_KEY, role);
    setAccountType(role);
    if (role === "driver" || role === "fleet_owner") setFleetChoiceSelected(true);
    setError("");

    // Keep the URL aligned with the user's explicit choice. Otherwise an old
    // role-specific link (for example, an email confirmation URL containing
    // role=driver) would select that old role again after a reload.
    const nextSearchParams = new URLSearchParams(searchParams);
    nextSearchParams.set("role", role);
    setSearchParams(nextSearchParams, { replace: true });
  };

  const handleDriverSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setError(getErrorMessage(error));
      setLoading(false);
    } else {
      const { data: authData } = await supabase.auth.getUser();
      // Admins use the same visible Driver login button, but their portal
      // access is determined exclusively by the existing admin profile role.
      // Never try to add a driver/fleet membership to an administrator.
      const { data: signedInProfile, error: signedInProfileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", authData.user.id)
        .maybeSingle();
      if (signedInProfileError || !signedInProfile) {
        await supabase.auth.signOut();
        setError("We could not verify your account role. Please try again or contact MoveZW support.");
        setLoading(false);
        return;
      }

      const isAdministrator = signedInProfile.role === "admin";

      // An invitation link can be opened using an existing MoveZW login.
      // Only the account that successfully signs in here can receive the
      // Driver membership; validate the one-time token before changing it.
      if (!isAdministrator && fleetInviteToken && accountType === "driver") {
        if (!inviteTermsAccepted) {
          await supabase.auth.signOut();
          setError("Please accept the Terms of Service before accepting this fleet invitation.");
          setLoading(false);
          return;
        }

        const { data: existingProfile, error: existingProfileError } = await supabase
          .from("profiles")
          .select("full_name, phone")
          .eq("id", authData.user.id)
          .maybeSingle();
        if (existingProfileError || !existingProfile) {
          await supabase.auth.signOut();
          setError("We could not load your existing MoveZW profile. Please try again.");
          setLoading(false);
          return;
        }

        const invitePhone = existingProfile.phone || phone.trim();
        const { error: inviteValidationError } = await supabase.rpc("validate_fleet_driver_invitation", {
          p_token: fleetInviteToken,
          p_phone: invitePhone,
        });
        if (inviteValidationError) {
          await supabase.auth.signOut();
          setError(getErrorMessage(inviteValidationError));
          setLoading(false);
          return;
        }

        const { error: addDriverError } = await supabase.rpc("register_my_account_role", {
          p_role: "driver",
          p_phone: invitePhone,
          p_full_name: existingProfile.full_name || authData.user.user_metadata?.full_name || "",
          p_terms_accepted: true,
        });
        if (addDriverError) {
          await supabase.auth.signOut();
          setError(getErrorMessage(addDriverError));
          setLoading(false);
          return;
        }

        const { error: acceptInviteError } = await supabase.rpc("accept_fleet_driver_invitation", {
          p_token: fleetInviteToken,
        });
        if (acceptInviteError) {
          await supabase.auth.signOut();
          setError(getErrorMessage(acceptInviteError));
          setLoading(false);
          return;
        }

        localStorage.setItem(LOGIN_ROLE_STORAGE_KEY, "driver");
        navigate("/driver/onboarding");
        return;
      }

      const addingRoleAfterEmailVerification = !isAdministrator
        && searchParams.get("add") === "1"
        && ["driver", "fleet_owner"].includes(accountType);

      if (addingRoleAfterEmailVerification) {
        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("full_name, phone")
          .eq("id", authData.user.id)
          .maybeSingle();
        if (profileError || !profile) {
          await supabase.auth.signOut();
          setError("We could not load your existing Customer profile. Please contact MoveZW support.");
          setLoading(false);
          return;
        }
        const { error: addError } = await supabase.rpc("register_my_account_role", {
          p_role: accountType,
          p_phone: profile.phone || "",
          p_full_name: profile.full_name || authData.user.user_metadata?.full_name || "",
          p_terms_accepted: true,
        });
        if (addError) {
          await supabase.auth.signOut();
          setError(getErrorMessage(addError));
          setLoading(false);
          return;
        }
        localStorage.setItem(LOGIN_ROLE_STORAGE_KEY, accountType);
      } else if (!isAdministrator) {
        const { data: memberships, error: membershipError } = await supabase
          .from("account_memberships")
          .select("role")
          .eq("user_id", authData.user.id);
        if (!membershipError && Array.isArray(memberships)
            && !memberships.some((membership) => membership.role === accountType)) {
          await supabase.auth.signOut();
          setError("This login does not have the selected portal yet. Sign in to an existing portal and add this account type first.");
          setLoading(false);
          return;
        }
      }
      // A client-side navigate here (not a hard window.location.href reload)
      // — AuthContext's onAuthStateChange listener already picks up the new
      // session reactively, so a full reload just adds a flash of the old
      // page as the browser tears down and repaints from scratch.
      navigate("/");
    }
  };

  // Customers never set a password (see Register.jsx's anonymous signup), so
  // there's no credential to check here — the edge function looks their
  // profile up by name+phone server-side (RLS blocks that from the client)
  // and hands back a one-time credential for the same account, which is
  // then exchanged for a real session below. Works from any device, not
  // just the one they signed up on.
  const handleCustomerSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const { data, error: fnError } = await supabase.functions.invoke("customer-relogin", {
      body: { full_name: fullName, phone },
    });
    if (fnError || data?.error) {
      setError(data?.error || getErrorMessage(fnError));
      setLoading(false);
      return;
    }
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: data.email, password: data.password });
    if (signInError) {
      setError(getErrorMessage(signInError));
      setLoading(false);
    } else {
      // A client-side navigate here (not a hard window.location.href reload)
      // — AuthContext's onAuthStateChange listener already picks up the new
      // session reactively, so a full reload just adds a flash of the old
      // page as the browser tears down and repaints from scratch.
      navigate("/");
    }
  };

  return (
    <AuthLayout
      icon={accountType === "driver" ? Truck : accountType === "fleet_owner" ? Building2 : ShoppingBag}
      title="Welcome back"
      subtitle="Log in to your account"
      showInstall
      footer={
        <>
          Don't have an account?{" "}
          <Link to="/register" className="text-primary font-medium hover:underline">
            Create one
          </Link>
        </>
      }
    >
      <div className="mb-5 space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={() => { selectAccountType("customer"); setFleetMenuOpen(false); setFleetChoiceSelected(true); }} aria-pressed={accountType === "customer"} className={cn("relative rounded-xl border-2 p-3 text-left transition-all", accountType === "customer" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border hover:border-primary/40")}>
            <ShoppingBag className={cn("w-5 h-5 mb-1.5", accountType === "customer" ? "text-primary" : "text-muted-foreground")} /><p className="text-sm font-semibold">Customer</p>
            {accountType === "customer" && <Check className="w-4 h-4 text-primary absolute top-2 right-2" />}
          </button>
          <button type="button" onClick={() => { selectAccountType("driver"); setFleetMenuOpen(false); setFleetChoiceSelected(false); }} aria-pressed={accountType === "driver" && !fleetMenuOpen} className={cn("relative rounded-xl border-2 p-3 text-left transition-all", accountType === "driver" && !fleetMenuOpen ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border hover:border-primary/40")}>
            <Truck className={cn("w-5 h-5 mb-1.5", accountType === "driver" && !fleetMenuOpen ? "text-primary" : "text-muted-foreground")} /><p className="text-sm font-semibold">Driver</p>
            {accountType === "driver" && !fleetMenuOpen && <Check className="w-4 h-4 text-primary absolute top-2 right-2" />}
          </button>
          <button type="button" onClick={() => { setAccountType("fleet_owner"); setFleetMenuOpen(true); setFleetChoiceSelected(false); setError(""); }} aria-pressed={fleetMenuOpen} className={cn("relative rounded-xl border-2 p-3 text-left transition-all", fleetMenuOpen ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border hover:border-primary/40")}>
            <Building2 className={cn("w-5 h-5 mb-1.5", fleetMenuOpen ? "text-primary" : "text-muted-foreground")} /><p className="text-sm font-semibold">Fleet</p>
            {fleetMenuOpen && <Check className="w-4 h-4 text-primary absolute top-2 right-2" />}
          </button>
        </div>
        {fleetMenuOpen && (
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <p className="mb-2 text-sm font-medium">Choose Fleet account</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { selectAccountType("driver"); setFleetChoiceSelected(true); }} aria-pressed={accountType === "driver" && fleetChoiceSelected} className={cn("rounded-lg border-2 px-3 py-2 text-sm font-semibold", accountType === "driver" && fleetChoiceSelected ? "border-primary bg-primary/5" : "border-border")}>Driver</button>
              <button type="button" onClick={() => { selectAccountType("fleet_owner"); setFleetChoiceSelected(true); }} aria-pressed={accountType === "fleet_owner" && fleetChoiceSelected} className={cn("rounded-lg border-2 px-3 py-2 text-sm font-semibold", accountType === "fleet_owner" && fleetChoiceSelected ? "border-primary bg-primary/5" : "border-border")}>Manager</button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
          {error}
        </div>
      )}

      {emailConfirmed && accountType !== "customer" && fleetChoiceSelected && (
        <div
          className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
          role="status"
        >
          <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{`Your email has been confirmed. Log in to your ${accountType === "fleet_owner" ? "Fleet Management" : "driver"} account.`}</span>
        </div>
      )}

      {fleetMenuOpen && !fleetChoiceSelected ? (
        <div className="rounded-lg border border-border bg-muted/30 p-4 text-center text-sm text-muted-foreground">Choose Driver or Manager above to continue to the correct Fleet login.</div>
      ) : accountType === "customer" ? (
        <form onSubmit={customerEmailLogin ? handleDriverSubmit : handleCustomerSubmit} className="space-y-4">
          {!customerEmailLogin && (
            <>
              <div className="space-y-2">
                <Label htmlFor="name">Full name</Label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                id="name"
                autoComplete="name"
                autoFocus
                placeholder="Tendai Moyo"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="pl-10 h-12"
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">Phone number</Label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="0772 123 456"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="pl-10 h-12"
                required
              />
            </div>
              </div>
            </>
          )}
          {customerEmailLogin && (
            <>
              <div className="space-y-2">
                <Label htmlFor="customer-email">Email</Label>
                <Input
                  id="customer-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-12"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="customer-password">Password</Label>
                <Input
                  id="customer-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-12"
                  required
                />
              </div>
            </>
          )}
          <Button type="submit" className="w-full h-12 font-medium" disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Logging in...
              </>
            ) : (
              "Log in"
            )}
          </Button>
          <button
            type="button"
            onClick={() => setCustomerEmailLogin((enabled) => !enabled)}
            className="w-full text-xs font-medium text-primary hover:underline"
          >
            {customerEmailLogin ? "Use name and phone instead" : "Log in with email and password"}
          </button>
        </form>
      ) : (
        <form onSubmit={handleDriverSubmit} className="space-y-4">
          {fleetInviteToken && (
            <>
              <div className="space-y-2">
                <Label htmlFor="invite-phone">Phone number on the fleet invitation</Label>
                <Input
                  id="invite-phone"
                  type="tel"
                  autoComplete="tel"
                  placeholder="0780 000 000"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="h-12"
                />
                <p className="text-xs text-muted-foreground">If your MoveZW profile already has a phone number, that saved number is checked. Otherwise enter the number supplied to your fleet manager.</p>
              </div>
              <label className="flex items-start gap-2.5 text-sm cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={inviteTermsAccepted}
                  onChange={(e) => setInviteTermsAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-primary"
                />
                <span className="text-muted-foreground">
                  I agree to MoveZW's{" "}
                  <Link to="/terms" target="_blank" className="font-medium text-primary hover:underline">Terms of Service</Link>
                </span>
              </label>
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                autoFocus
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 h-12"
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Password</Label>
              <Link to="/forgot-password" className="text-xs text-primary hover:underline">
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10 pr-10 h-12"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <Button type="submit" className="w-full h-12 font-medium" disabled={loading}>
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Logging in...
              </>
            ) : (
              "Log in"
            )}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
