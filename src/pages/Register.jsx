import EmailConfirmationHelp from "@/components/EmailConfirmationHelp";
import React, { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UserPlus, Mail, Lock, Loader2, Truck, ShoppingBag, Check, Building2 } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";
import { cn, getErrorMessage } from "@/lib/utils";
import { toast } from "@/components/ui/use-toast";
import { useDocumentMeta } from "@/lib/useDocumentMeta";
import { DRIVER_CONFIRMATION_REDIRECT_URL, FLEET_OWNER_CONFIRMATION_REDIRECT_URL } from "@/lib/authRedirects";

export default function Register() {
  const localPreview = import.meta.env.DEV && import.meta.env.VITE_FLEET_DEMO_ONLY === "true";
  useDocumentMeta("Sign Up | MoveZW", "Create a free MoveZW account to book verified transport or start earning as a driver in Zimbabwe.");
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  // Landing page CTAs link here with ?role=driver or ?role=customer so
  // "Become a Driver" / "Book Transport" land pre-selected instead of
  // requiring a second click.
  const roleParam = searchParams.get("role");
  const [fleetInviteToken] = useState(() => searchParams.get("fleet_invite")?.trim() || "");

  useEffect(() => {
    if (!searchParams.has("fleet_invite")) return;
    const cleanParams = new URLSearchParams(searchParams);
    cleanParams.delete("fleet_invite");
    navigate({
      pathname: location.pathname,
      search: cleanParams.toString() ? `?${cleanParams.toString()}` : "",
    }, { replace: true });
  }, [location.pathname, navigate, searchParams]);
  const [accountType, setAccountType] = useState(
    fleetInviteToken || roleParam === "driver" ? "driver" : roleParam === "fleet_owner" ? "fleet_owner" : "customer"
  );
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [fleetUsername, setFleetUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Driven off history state (set via the replace-then-push below) rather
  // than plain local state, so the back button from this screen lands on
  // /login instead of wherever the person was before /register.
  const done = location.state?.justRegistered === true;
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [isAddingMembership, setIsAddingMembership] = useState(false);
  const [isAnonymousAccount, setIsAnonymousAccount] = useState(false);
  const [membershipConfirmationSent, setMembershipConfirmationSent] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!active || !data?.user) return;

      // A fleet invitation belongs to the person named by the fleet manager,
      // not whichever account happens to be signed in on this device. Start
      // every invitation in a clean, signed-out registration state by default.
      // The invitation token remains in component state, so it survives this
      // local sign-out and is attached to the new driver's verified account.
      if (fleetInviteToken) {
        setLoading(true);
        const { error: signOutError } = await supabase.auth.signOut();
        if (!active) return;
        setLoading(false);
        if (signOutError) {
          setError(getErrorMessage(signOutError));
          return;
        }
        setIsAddingMembership(false);
        setIsAnonymousAccount(false);
        setFullName("");
        setPhone("");
        setEmail("");
        setPassword("");
        setConfirmPassword("");
        return;
      }

      setIsAddingMembership(true);
      setIsAnonymousAccount(Boolean(data.user.is_anonymous));
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, phone")
        .eq("id", data.user.id)
        .maybeSingle();
      if (active && profile) {
        setFullName(profile.full_name || "");
        setPhone(profile.phone || "");
      }
      if (active) setEmail(data.user.email || "");
    });
    return () => { active = false; };
  }, []);

  const useDifferentAccount = async () => {
    setLoading(true);
    const { error: signOutError } = await supabase.auth.signOut();
    setLoading(false);
    if (signOutError) {
      setError(getErrorMessage(signOutError));
      return;
    }
    setIsAddingMembership(false);
    setIsAnonymousAccount(false);
    setFullName("");
    setPhone("");
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (fleetInviteToken && accountType !== "driver") {
      setError("This link is a Driver invitation. Keep Driver selected to accept it.");
      setAccountType("driver");
      return;
    }
    if (!agreedToTerms) {
      setError("You must agree to the Terms of Service to create an account");
      return;
    }

    // A signed-in person adds another portal to the same Auth identity.
    // Anonymous legacy Customer accounts first upgrade to a verified email
    // login, then finish the membership addition after email confirmation.
    const { data: currentAuth } = await supabase.auth.getUser();
    if (currentAuth?.user) {
      setLoading(true);

      if (currentAuth.user.is_anonymous && accountType !== "customer") {
        if (password !== confirmPassword || password.length < 6) {
          setLoading(false);
          setError(password !== confirmPassword
            ? "Passwords do not match"
            : "Password must be at least 6 characters");
          return;
        }
        const confirmationUrl = new URL(
          accountType === "fleet_owner"
            ? FLEET_OWNER_CONFIRMATION_REDIRECT_URL
            : DRIVER_CONFIRMATION_REDIRECT_URL
        );
        confirmationUrl.searchParams.set("add", "1");
        const { error: upgradeError } = await supabase.auth.updateUser(
          {
            email,
            password,
            ...(fleetInviteToken ? { data: { fleet_invite_token: fleetInviteToken } } : {}),
          },
          { emailRedirectTo: confirmationUrl.toString() }
        );
        setLoading(false);
        if (upgradeError) {
          setError(getErrorMessage(upgradeError));
          return;
        }
        setMembershipConfirmationSent(true);
        return;
      }

      // Validate a fleet invitation against this signed-in identity before
      // adding Driver membership. This prevents an expired, deleted, or
      // mismatched invitation from leaving an unrelated Driver portal behind.
      if (fleetInviteToken) {
        const { error: inviteValidationError } = await supabase.rpc("validate_fleet_driver_invitation", {
          p_token: fleetInviteToken,
          p_phone: phone,
        });
        if (inviteValidationError) {
          setLoading(false);
          setError(getErrorMessage(inviteValidationError));
          return;
        }
      }

      const { error: membershipError } = await supabase.rpc("register_my_account_role", {
        p_role: accountType,
        p_phone: phone,
        p_full_name: fullName,
        p_terms_accepted: agreedToTerms,
      });
      setLoading(false);
      if (membershipError) {
        setError(getErrorMessage(membershipError));
        return;
      }
      if (fleetInviteToken) {
        const { error: acceptError } = await supabase.rpc("accept_fleet_driver_invitation", { p_token: fleetInviteToken });
        if (acceptError) {
          setLoading(false);
          setError(getErrorMessage(acceptError));
          return;
        }
      }
      localStorage.setItem("movezw_login_role", accountType);
      window.location.href = accountType === "fleet_owner"
        ? "/business/onboarding"
        : accountType === "driver"
          ? "/driver/onboarding"
          : "/customer";
      return;
    }

    if (accountType !== "customer") {
      if (password !== confirmPassword) {
        setError("Passwords do not match");
        return;
      }
      if (password.length < 6) {
        setError("Password must be at least 6 characters");
        return;
      }
    }

    // Cap each phone number at one account per role. The server-side RPC
    // checks profiles without exposing other users' records through RLS.
    setLoading(true);
    const { data: hasAccount, error: checkErr } = await supabase.rpc("fn_phone_has_account", {
      p_phone: phone,
      p_role: accountType,
    });
    if (checkErr) {
      setLoading(false);
      setError(getErrorMessage(checkErr));
      return;
    }
    if (hasAccount) {
      setLoading(false);
      setError(`This phone number is already registered for ${accountType === "fleet_owner" ? "Fleet Management" : accountType}.`);
      return;
    }

    // Customers get a frictionless, no-email/no-password signup — a real
    // Supabase auth session via signInAnonymously(), just tagged with their
    // name/phone/role like a normal signup. Temporary while the customer
    // base is still small; trades away password-based account recovery
    // (clearing the browser or switching devices loses this account) for
    // zero signup friction. Drivers and fleet owners use email/password
    // signup and email confirmation below.
    if (accountType === "customer") {
      const { data, error } = await supabase.auth.signInAnonymously({
        options: { data: { full_name: fullName, phone, role: "customer" } },
      });
      setLoading(false);
      if (error) {
        setError(getErrorMessage(error));
        return;
      }
      sessionStorage.setItem("movzw_signup_role", "customer");
      sessionStorage.setItem("movzw_signup_user_id", data.user.id);
      sessionStorage.setItem("movzw_signup_phone", phone);
      sessionStorage.setItem("movzw_signup_terms_accepted", "1");
      toast({ title: `Welcome, ${fullName.split(" ")[0]}!`, description: "Your account is ready." });
      navigate("/");
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      // role and phone travel in the auth user's metadata (not just
      // sessionStorage) so handle_new_user() can set them correctly on the
      // profiles row from the start — sessionStorage alone doesn't survive
      // email confirmation reliably, since that link is often opened in a
      // different tab/app.
      options: {
        data: {
          full_name: fullName,
          phone,
          role: accountType,
          ...(fleetInviteToken && accountType === "driver" ? { fleet_invite_token: fleetInviteToken } : {}),
        },
        // Hardcoded, not window.location.origin — inside the native
        // Android app that's https://localhost (Capacitor's WebView
        // origin), not the real site, which would send a confirmation
        // link nobody could open.
        // The role query opens the matching login tab, while `confirmed=1`
        // lets the login screen explain that the email was successfully verified.
        // Native Android app links preserve both query parameters.
        emailRedirectTo: accountType === "fleet_owner"
          ? FLEET_OWNER_CONFIRMATION_REDIRECT_URL
          : DRIVER_CONFIRMATION_REDIRECT_URL,
      },
    });
    setLoading(false);
    if (error) {
      setError(getErrorMessage(error));
      return;
    }
    // A successful signup must contain a real Auth user. Supabase may return
    // an intentionally non-specific response for an address that is already
    // registered; an empty identities list distinguishes that response from
    // a newly created account without exposing any account details.
    if (!data?.user?.id) {
      setError("We could not create your account. Please try again.");
      return;
    }
    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      setError("This email may already be registered. Try logging in or resetting your password.");
      return;
    }
    // Tagged with the exact account it belongs to so a stale flag from an
    // earlier signup in this same browser tab can never be misread as
    // belonging to a different account that logs in later — see AuthContext.jsx.
    sessionStorage.setItem("movzw_signup_role", accountType);
    sessionStorage.setItem("movzw_signup_user_id", data.user.id);
    sessionStorage.setItem("movzw_signup_phone", phone);
    sessionStorage.setItem("movzw_signup_terms_accepted", "1");

    // Supabase only asks for email confirmation when that's actually turned
    // on ("Confirm email" in Auth settings) — when it's off, signUp() logs
    // the person straight in (data.session is set) and there's nothing to
    // check their email for, so showing "check your email" here would be
    // straight-up wrong, not just premature.
    if (data.session) {
      toast({ title: `Welcome, ${fullName.split(" ")[0]}!`, description: "Your account is ready." });
      navigate(fleetInviteToken && accountType === "driver" ? "/driver/onboarding" : "/");
      return;
    }
    // Swaps this history entry for /login, then lands back on /register
    // (now showing the "check your email" screen via location.state) — so
    // pressing back from here goes straight to /login, the actual next
    // step, rather than back to the empty form or wherever they started.
    navigate("/login", { replace: true });
    navigate("/register", { state: { justRegistered: true } });
  };

  if (membershipConfirmationSent) {
    return (
      <AuthLayout icon={Mail} title="Verify your email" subtitle={`We sent a confirmation link to ${email}`}>
        <div className="space-y-4 text-center">
          <p className="text-sm text-muted-foreground">
            Confirm this email address, then log in with the email and password you just created. MoveZW will attach the selected portal to your existing Customer identity.
          </p>
          <Button type="button" className="w-full h-12" onClick={() => navigate(`/login?role=${accountType}&add=1`)}>
            Continue to login
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (done) {
    return (
      <AuthLayout icon={Mail} title="Check your email" subtitle={`We sent a confirmation link to ${email}`}>
        <div className="space-y-4">
          <EmailConfirmationHelp email={email} />
          <p className="text-sm text-muted-foreground text-center">
            Click the link in that email to activate your account, then come back and log in.
          </p>
          <Button
            type="button"
            variant="outline"
            className="w-full h-12 font-medium"
            onClick={() => navigate(`/login?role=${accountType}`)}
          >
            Back to {accountType === "fleet_owner" ? "Fleet Management" : "driver"} login
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      icon={UserPlus}
      title="Create your account"
      subtitle="Join MoveZW to move goods across Zimbabwe"
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="text-primary font-medium hover:underline">Log in</Link>
        </>
      }
    >
      {isAddingMembership && (
        <div className="mb-4 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm text-foreground">
          <p className="font-semibold">You are already signed in{email ? ` as ${email}` : ""}.</p>
          {fleetInviteToken ? (
            <p className="mt-1 text-muted-foreground">
              This invitation will add the Driver portal to this same MoveZW identity. Your existing Customer or other portal remains available; you do not need a second login. Continue only if this is the invited driver's own account.
            </p>
          ) : (
            <p className="mt-1 text-muted-foreground">
              Adding {accountType === "fleet_owner" ? "Fleet Management" : accountType === "driver" ? "Driver" : "Customer"} will attach that portal to this same MoveZW identity. Your other account types will remain available.
            </p>
          )}
          {isAnonymousAccount && accountType !== "customer" && (
            <p className="mt-1 text-muted-foreground">Your Customer login needs a verified email and password before Driver or Fleet Management can be added.</p>
          )}
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={useDifferentAccount} disabled={loading}>
            Use a different account
          </Button>
        </div>
      )}

      {!fleetInviteToken && roleParam !== "driver" && <div className="mb-5">
        <Label className="mb-2 block">I want to</Label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button type="button" onClick={() => setAccountType("customer")}
            className={cn("relative rounded-xl border-2 p-3 text-left transition-all",
              accountType === "customer" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border hover:border-primary/40")}>
            <ShoppingBag className={cn("w-5 h-5 mb-1.5", accountType === "customer" ? "text-primary" : "text-muted-foreground")} />
            <p className="text-sm font-semibold">Send goods</p>
            <p className="text-[11px] text-muted-foreground">I need transport</p>
            {accountType === "customer" && <Check className="w-4 h-4 text-primary absolute top-2 right-2" />}
          </button>
          <button type="button" onClick={() => setAccountType("driver")}
            className={cn("relative rounded-xl border-2 p-3 text-left transition-all",
              accountType === "driver" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border hover:border-primary/40")}>
            <Truck className={cn("w-5 h-5 mb-1.5", accountType === "driver" ? "text-primary" : "text-muted-foreground")} />
            <p className="text-sm font-semibold">Drive & earn</p>
            <p className="text-[11px] text-muted-foreground">I offer transport</p>
            {accountType === "driver" && <Check className="w-4 h-4 text-primary absolute top-2 right-2" />}
          </button>
          {!fleetInviteToken && roleParam !== "driver" && <button type="button" onClick={() => setAccountType("fleet_owner")}
            aria-pressed={accountType === "fleet_owner"}
            className={cn("relative rounded-xl border-2 p-3 text-left transition-all",
              accountType === "fleet_owner" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border hover:border-primary/40")}>
            <Building2 className={cn("w-5 h-5 mb-1.5", accountType === "fleet_owner" ? "text-primary" : "text-muted-foreground")} />
            <p className="text-sm font-semibold">Fleet Management</p>
            <p className="text-[11px] text-muted-foreground">Manage my fleet</p>
            {accountType === "fleet_owner" && <Check className="w-4 h-4 text-primary absolute top-2 right-2" />}
          </button>}
        </div>
      </div>}

      {error && <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">{error}</div>}
      {localPreview && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Local preview only. Account creation is disabled; no data will be saved.</div>}

      <form onSubmit={handleSubmit} className="space-y-4">
        {fleetInviteToken && (
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm">
            <p className="font-medium">Already have a MoveZW account?</p>
            <p className="mt-1 text-muted-foreground">Sign in to your own account to accept this invitation. Your existing account will be used; no duplicate login will be created.</p>
            <Link
              to={"/login?role=driver&fleet_invite=" + encodeURIComponent(fleetInviteToken)}
              className="mt-2 inline-block font-semibold text-primary hover:underline"
            >
              Sign in with my existing account
            </Link>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="name">Full name</Label>
          <Input id="name" placeholder="Tendai Moyo" value={fullName} onChange={(e) => setFullName(e.target.value)} className="h-12" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="phone">Phone number</Label>
          <Input id="phone" type="tel" placeholder="0772 123 456" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-12" required />
        </div>
        {accountType !== "customer" && (!isAddingMembership || isAnonymousAccount) && (
          <>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="pl-10 h-12" required />
                {accountType === "fleet_owner" && <p className="mt-1 text-xs text-muted-foreground">Use an email address you can verify. If you already have a MoveZW login, sign in first and add Fleet Management to that same account.</p>}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input id="password" type="password" autoComplete="new-password" placeholder="••••••" value={password} onChange={(e) => setPassword(e.target.value)} className="pl-10 h-12" required />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm">Confirm</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input id="confirm" type="password" autoComplete="new-password" placeholder="••••••" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="pl-10 h-12" required />
                </div>
              </div>
            </div>
          </>
        )}
        <label className="flex items-start gap-2.5 text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            checked={agreedToTerms}
            onChange={(e) => setAgreedToTerms(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-border accent-primary shrink-0"
          />
          <span className="text-muted-foreground">
            I agree to MoveZW's{" "}
            <Link to="/terms" target="_blank" className="text-primary font-medium hover:underline">
              Terms of Service
            </Link>
          </span>
        </label>
        <Button type="submit" className="w-full h-12 font-medium" disabled={localPreview || loading || !agreedToTerms}>
          {localPreview ? "Local preview only" : loading ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating account...</>) : "Create account"}
        </Button>
      </form>
    </AuthLayout>
  );
}
