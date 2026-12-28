import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Building2, Loader2, ArrowLeft, Camera, IdCard, FileText } from "lucide-react";
import { toast } from "@/components/ui/use-toast";

const INDUSTRIES = ["Logistics", "Retail", "Manufacturing", "Agriculture", "Construction", "Other"];
const MAX_FILE_SIZE = 10 * 1024 * 1024;

export default function BusinessOnboarding() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [existingApplication, setExistingApplication] = useState(null);
  const [loadingApplication, setLoadingApplication] = useState(true);
  const [form, setForm] = useState({
    company_name: "", owner_name: user?.full_name || "", industry: "Logistics",
    contact_email: user?.email || "", contact_phone: user?.phone || "", address: "", tax_id: "",
  });
  const [nationalIdFile, setNationalIdFile] = useState(null);
  const [selfieFile, setSelfieFile] = useState(null);
  const [registrationFile, setRegistrationFile] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadExisting = async () => {
      if (!user?.id) { setLoadingApplication(false); return; }
      const { data, error } = await supabase.from("businesses")
        .select("id, owner_name, company_name, industry, contact_email, contact_phone, address, tax_id, national_id_path, profile_photo_path, registration_doc_path, status, review_note")
        .eq("owner_id", user.id).order("created_at", { ascending: false }).limit(1);
      if (cancelled) return;
      if (!error && data?.[0]) {
        const application = data[0];
        if (application.status === "active") {
          navigate("/business", { replace: true });
          return;
        }
        if (application.status === "pending") {
          navigate("/business/pending", { replace: true });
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

  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const uploadDocument = async (file, label, imageOnly = false) => {
    if (!file) return null;
    if (file.size > MAX_FILE_SIZE) throw new Error(label + " must be smaller than 10 MB.");
    const allowed = imageOnly
      ? ["image/jpeg", "image/png", "image/webp"]
      : ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      throw new Error(imageOnly ? label + " must be a JPG, PNG, or WEBP image." : label + " must be a PDF, JPG, PNG, or WEBP file.");
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = user.id + "/fleet/" + crypto.randomUUID() + "-" + safeName;
    const { error } = await supabase.storage.from("verification-docs").upload(path, file, { upsert: false });
    if (error) throw error;
    return path;
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!user?.id || user.role !== "fleet_owner") {
      navigate("/", { replace: true });
      return;
    }
    setLoading(true);
    try {
      const [nationalIdPath, profilePhotoPath, registrationDocPath] = await Promise.all([
        uploadDocument(nationalIdFile, "National ID picture", true),
        uploadDocument(selfieFile, "Profile selfie", true),
        uploadDocument(registrationFile, "Company registration document", false),
      ]);

      if (existingApplication) {
        const { error } = await supabase.rpc("resubmit_fleet_business", {
          p_business_id: existingApplication.id,
          p_owner_name: form.owner_name.trim(),
          p_company_name: form.company_name.trim(),
          p_industry: form.industry,
          p_contact_email: form.contact_email.trim(),
          p_contact_phone: form.contact_phone.trim() || null,
          p_address: form.address.trim() || null,
          p_tax_id: form.tax_id.trim() || null,
          p_national_id_path: nationalIdPath || existingApplication.national_id_path,
          p_registration_doc_path: registrationDocPath || existingApplication.registration_doc_path,
          p_profile_photo_path: profilePhotoPath || existingApplication.profile_photo_path,
        });
        if (error) throw error;
        toast({ title: "Fleet application resubmitted", description: "Your corrected details and documents are awaiting admin review." });
      } else {
        if (!nationalIdPath || !profilePhotoPath || !registrationDocPath) {
          throw new Error("A National ID picture, a profile selfie, and the company registration document are compulsory.");
        }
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
          profile_photo_path: profilePhotoPath,
          registration_doc_path: registrationDocPath,
          status: "pending",
        });
        if (error) throw error;
        sessionStorage.removeItem("movzw_signup_role");
        sessionStorage.removeItem("movzw_signup_user_id");
        toast({ title: "Fleet application submitted", description: "Your details are awaiting MoveZW admin review." });
      }
      navigate("/business/pending", { replace: true });
    } catch (error) {
      toast({ title: "Could not submit fleet application", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  if (loadingApplication) return <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">Loading your fleet application…</div>;

  return (
    <div className="min-h-screen bg-muted/40 flex items-center justify-center p-4">
      <div className="w-full max-w-lg">
        <button onClick={() => navigate("/")} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-4">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="bg-card rounded-2xl border border-border card-shadow p-6 animate-rise">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center"><Building2 className="w-6 h-6" /></div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">{existingApplication ? "Update your fleet application" : "Register your fleet"}</h1>
              <p className="text-sm text-muted-foreground">{existingApplication ? "Correct the requested details and resubmit for review." : "Submit your details and identity documents for admin review."}</p>
            </div>
          </div>
          {existingApplication?.review_note && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><strong>MoveZW Admin message:</strong><p className="mt-1 whitespace-pre-wrap">{existingApplication.review_note}</p></div>}
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="cn">Company / fleet name</Label><Input id="cn" required value={form.company_name} onChange={(e) => set("company_name", e.target.value)} placeholder="Moyo Logistics Pvt Ltd" /></div>
            <div className="space-y-2"><Label htmlFor="owner">Owner / contact person</Label><Input id="owner" required value={form.owner_name} onChange={(e) => set("owner_name", e.target.value)} placeholder="Full name" /></div>
            <div className="space-y-2"><Label htmlFor="ind">Industry</Label><select id="ind" value={form.industry} onChange={(e) => set("industry", e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm">{INDUSTRIES.map((item) => <option key={item}>{item}</option>)}</select></div>
            <div className="space-y-3 rounded-xl border border-border p-3">
              <div><p className="text-sm font-semibold">Compulsory identity verification</p><p className="text-xs text-muted-foreground">Upload clear, readable images. JPG, PNG or WEBP, maximum 10 MB each.</p></div>
              <div className="space-y-2"><Label htmlFor="national-id"><IdCard className="mr-1 inline h-4 w-4" /> National ID picture *</Label><Input id="national-id" type="file" required={!existingApplication?.national_id_path} accept="image/jpeg,image/png,image/webp" onChange={(e) => setNationalIdFile(e.target.files?.[0] || null)} /><p className="text-xs text-muted-foreground">{existingApplication?.national_id_path ? "A National ID image is already on file. Upload a replacement only if it needs updating." : "A picture of the National ID is required."}</p></div>
              <div className="space-y-2"><Label htmlFor="selfie"><Camera className="mr-1 inline h-4 w-4" /> Fleet manager profile picture (selfie) *</Label><Input id="selfie" type="file" required={!existingApplication?.profile_photo_path} accept="image/jpeg,image/png,image/webp" capture="user" onChange={(e) => setSelfieFile(e.target.files?.[0] || null)} /><p className="text-xs text-muted-foreground">{existingApplication?.profile_photo_path ? "A selfie is already on file. Upload a replacement if needed." : "Take or upload a clear selfie showing the fleet manager's face."}</p></div>
            </div>
            <div className="space-y-2"><Label htmlFor="registration-doc"><FileText className="mr-1 inline h-4 w-4" /> Company registration document *</Label><Input id="registration-doc" type="file" required={!existingApplication?.registration_doc_path} accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setRegistrationFile(e.target.files?.[0] || null)} /></div>
            <div className="space-y-2"><Label htmlFor="tax">Tax / registration ID</Label><Input id="tax" value={form.tax_id} onChange={(e) => set("tax_id", e.target.value)} placeholder="BP-1234" /></div>
            <div className="space-y-2"><Label htmlFor="em">Contact email</Label><Input id="em" type="email" value={form.contact_email} disabled required /><p className="text-xs text-muted-foreground">Verified Fleet Management email used for fleet communications.</p></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2"><Label htmlFor="ph">Phone</Label><Input id="ph" type="tel" value={form.contact_phone} onChange={(e) => set("contact_phone", e.target.value)} placeholder="0772 123 456" /></div>
              <div className="space-y-2"><Label htmlFor="ad">Address</Label><Input id="ad" value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="Harare" /></div>
            </div>
            <div className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">Your fleet account remains subject to document verification and MoveZW Admin review.</div>
            <Button type="submit" className="w-full h-12" disabled={loading}>{loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting…</> : existingApplication ? "Resubmit for approval" : "Submit for approval"}</Button>
          </form>
        </div>
      </div>
    </div>
  );
}
