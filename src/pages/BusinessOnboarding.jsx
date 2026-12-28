import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Building2, Loader2, ArrowLeft } from "lucide-react";
import { toast } from "@/components/ui/use-toast";

const INDUSTRIES = ["Logistics", "Retail", "Manufacturing", "Agriculture", "Construction", "Other"];

export default function BusinessOnboarding() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [existingApplication, setExistingApplication] = useState(null);
  const [loadingApplication, setLoadingApplication] = useState(true);
  const [form, setForm] = useState({
    company_name: "",
    owner_name: user?.full_name || "",
    industry: "Logistics",
    contact_email: user?.email || "",
    contact_phone: user?.phone || "",
    address: "",
    tax_id: "",
  });
  const [nationalIdFile, setNationalIdFile] = useState(null);
  const [registrationFile, setRegistrationFile] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadExisting = async () => {
      if (!user?.id) return;
      const { data, error } = await supabase.from("businesses")
        .select("id, owner_name, company_name, industry, contact_email, contact_phone, address, tax_id, national_id_path, registration_doc_path, status")
        .eq("owner_id", user.id).order("created_at", { ascending: false }).limit(1);
      if (cancelled) return;
      if (!error && data?.[0]) {
        const application = data[0];
        if (application.status === "active" || application.status === "pending") {
          navigate(application.status === "active" ? "/business" : "/business/pending", { replace: true });
          return;
        }
        setExistingApplication(application);
        setForm({
          company_name: application.company_name || "", owner_name: application.owner_name || "",
          industry: application.industry || "Logistics", contact_email: application.contact_email || user.email || "",
          contact_phone: application.contact_phone || "", address: application.address || "", tax_id: application.tax_id || "",
        });
      }
      setLoadingApplication(false);
    };
    loadExisting();
    return () => { cancelled = true; };
  }, [user?.id, navigate]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const uploadDocument = async (file, label) => {
    if (!file) throw new Error(`Choose a ${label} document.`);
    if (file.size > 10 * 1024 * 1024) throw new Error(`${label} must be smaller than 10 MB.`);
    if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
      throw new Error(`${label} must be a PDF, JPG, or PNG file.`);
    }
    const path = `${user.id}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const { error } = await supabase.storage.from("fleet-verification-docs").upload(path, file, { upsert: false });
    if (error) throw error;
    return path;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!user?.id || user.role !== "fleet_owner") {
      navigate("/", { replace: true });
      return;
    }

    setLoading(true);
    try {
      // A fleet owner must have one application only. Never create a second
      // business record if an earlier application is already pending/approved.
      const { data: existing, error: lookupError } = await supabase
        .from("businesses")
        .select("id, status")
        .eq("owner_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1);
      if (lookupError) throw lookupError;
      if (existing?.[0]) {
        navigate(existing[0].status === "active" ? "/business" : "/business/pending", { replace: true });
        return;
      }

      const [nationalIdPath, registrationDocPath] = await Promise.all([
        uploadDocument(nationalIdFile, "national ID"),
        uploadDocument(registrationFile, "company registration"),
      ]);

      const { error } = await supabase.from("businesses").insert({
        owner_id: user.id,
        owner_name: form.owner_name.trim(),
        company_name: form.company_name.trim(),
        industry: form.industry,
        contact_email: form.contact_email.trim(),
        contact_phone: form.contact_phone.trim() || null,
        address: form.address.trim() || null,
        tax_id: form.tax_id.trim() || null,
        national_id_path: nationalIdPath,
        registration_doc_path: registrationDocPath,
        // The database trigger also forces pending status for non-admin
        // inserts, so changing this client value cannot self-approve an account.
        status: "pending",
      });
      if (error) throw error;
      sessionStorage.removeItem("movzw_signup_role");
      sessionStorage.removeItem("movzw_signup_user_id");
      toast({
        title: "Fleet application submitted",
        description: "Your details are awaiting MoveZW admin approval.",
      });
      navigate("/business/pending", { replace: true });
    } catch (err) {
      toast({ title: "Could not submit fleet application", description: err.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-muted/40 flex items-center justify-center p-4">
      <div className="w-full max-w-lg">
        <button onClick={() => navigate("/")} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-4">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="bg-card rounded-2xl border border-border card-shadow p-6 animate-rise">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">Register your fleet</h1>
              <p className="text-sm text-muted-foreground">Submit your company details for admin review.</p>
            </div>
          </div>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cn">Company / fleet name</Label>
              <Input id="cn" required value={form.company_name} onChange={(e) => set("company_name", e.target.value)} placeholder="Moyo Logistics Pvt Ltd" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner">Owner / contact person</Label>
              <Input id="owner" required value={form.owner_name} onChange={(e) => set("owner_name", e.target.value)} placeholder="Full name" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="ind">Industry</Label>
                <select id="ind" value={form.industry} onChange={(e) => set("industry", e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
                  {INDUSTRIES.map((i) => <option key={i}>{i}</option>)}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="national-id">Owner national ID (PDF, JPG, or PNG; max 10 MB)</Label>
                  <Input id="national-id" required={!existingApplication} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setNationalIdFile(e.target.files?.[0] || null)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="registration-doc">Company registration document (PDF, JPG, or PNG; max 10 MB)</Label>
                  <Input id="registration-doc" required={!existingApplication} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setRegistrationFile(e.target.files?.[0] || null)} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="tax">Tax / registration ID</Label>
                <Input id="tax" value={form.tax_id} onChange={(e) => set("tax_id", e.target.value)} placeholder="BP-1234" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="em">Contact email</Label>
              <Input id="em" type="email" value={form.contact_email} disabled required />
              <p className="text-xs text-muted-foreground">This is the verified email used to register this separate Fleet Management account and will be used for fleet communications.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="ph">Phone</Label>
                <Input id="ph" type="tel" value={form.contact_phone} onChange={(e) => set("contact_phone", e.target.value)} placeholder="0772 123 456" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ad">Address</Label>
                <Input id="ad" value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="Harare" />
              </div>
            </div>
            <div className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
              Your fleet account will remain pending until MoveZW reviews and approves the application.
            </div>
            <Button type="submit" className="w-full h-12" disabled={loading}>
              {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting…</> : existingApplication ? "Resubmit for approval" : "Submit for approval"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
