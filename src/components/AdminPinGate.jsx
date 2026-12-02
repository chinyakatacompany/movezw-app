import { useEffect, useState } from "react";
import { LockKeyhole, Loader2, ShieldCheck } from "lucide-react";
import { supabase } from "@/api/supabaseClient";

export default function AdminPinGate({ children }) {
  const [mode, setMode] = useState("loading");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    supabase.rpc("admin_pin_status").then(({ data, error: rpcError }) => {
      if (!active) return;
      if (rpcError) { setError("Unable to check admin PIN security. Please refresh."); setMode("error"); }
      else setMode(data ? "verify" : "setup");
    });
    return () => { active = false; };
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(pin)) { setError("Enter exactly six digits."); return; }
    if (mode === "setup" && pin !== confirmPin) { setError("The PINs do not match."); return; }
    setBusy(true);
    try {
      if (mode === "setup") {
        const { error: setupError } = await supabase.rpc("admin_pin_setup", { p_pin: pin });
        if (setupError) throw setupError;
        setMode("unlocked");
      } else {
        const { data, error: verifyError } = await supabase.rpc("admin_pin_verify", { p_pin: pin });
        if (verifyError) throw verifyError;
        if (!data) throw new Error("Incorrect PIN, or too many attempts. Try again in 15 minutes if locked.");
        setMode("unlocked");
      }
      setPin("");
      setConfirmPin("");
    } catch (e) { setError(e.message || "PIN verification failed."); }
    finally { setBusy(false); }
  };

  if (mode === "loading") return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin" /></div>;
  if (mode === "unlocked") return children;
  return <div className="min-h-[70vh] flex items-center justify-center p-5">
    <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border bg-card p-6 shadow-sm space-y-4">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary"><LockKeyhole /></div>
      <div className="text-center">
        <h2 className="text-xl font-bold">{mode === "setup" ? "Secure your admin account" : "Admin PIN required"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{mode === "setup" ? "Create a six-digit PIN. You will need it whenever you enter the admin console after signing in." : "Enter your six-digit admin PIN to continue."}</p>
      </div>
      <label className="block text-sm font-medium">Six-digit PIN
        <input autoFocus inputMode="numeric" autoComplete="one-time-code" type="password" maxLength={6} pattern="[0-9]{6}" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g,"").slice(0,6))} className="mt-1 h-12 w-full rounded-xl border bg-background px-4 text-center text-2xl tracking-[0.5em]" required />
      </label>
      {mode === "setup" && <label className="block text-sm font-medium">Confirm PIN
        <input inputMode="numeric" type="password" maxLength={6} value={confirmPin} onChange={e => setConfirmPin(e.target.value.replace(/\D/g,"").slice(0,6))} className="mt-1 h-12 w-full rounded-xl border bg-background px-4 text-center text-2xl tracking-[0.5em]" required />
      </label>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <button disabled={busy || pin.length !== 6 || (mode === "setup" && confirmPin.length !== 6)} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-foreground disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        {mode === "setup" ? "Create admin PIN" : "Unlock admin"}
      </button>
    </form>
  </div>;
}
