import { createClient } from "npm:@supabase/supabase-js@2";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://www.movezw.co.zw").replace(/\/$/, "");
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function serviceKey() { if (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!; try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}")?.default ?? ""; } catch { return ""; } }
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }
function escapeHtml(value: string) { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!); }
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const callerClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authorization } } });
    const { data: { user: caller }, error: authError } = await callerClient.auth.getUser();
    if (authError || !caller) return json({ error: "Sign in to invite a fleet driver." }, 401);
    const body = await req.json().catch(() => ({}));
    const businessId = typeof body.business_id === "string" ? body.business_id : "";
    const rosterId = typeof body.roster_id === "string" ? body.roster_id : "";
    if (!businessId || !rosterId) return json({ error: "Business and driver record are required." }, 400);
    const { data: canManage, error: accessError } = await callerClient.rpc("fleet_business_access", { p_business_id: businessId, p_require_active: true });
    if (accessError || canManage !== true) return json({ error: "You are not authorised to invite drivers for this fleet." }, 403);
    const key = serviceKey();
    if (!key) return json({ error: "The secure invitation service is not configured." }, 500);
    const admin = createClient(SUPABASE_URL, key);
    const { data: roster, error: rosterError } = await admin.from("fleet_driver_roster").select("id,business_id,full_name,phone,invite_email,linked_user_id,status").eq("id", rosterId).eq("business_id", businessId).maybeSingle();
    if (rosterError) throw rosterError;
    if (!roster) return json({ error: "The fleet driver record could not be found." }, 404);
    if (!roster.invite_email) return json({ error: "Add an email address before sending an invitation." }, 400);
    if (roster.linked_user_id) return json({ ok: true, email_sent: false, linked: true, message: "This driver is already linked to a MoveZW account." });
    const email = roster.invite_email.trim().toLowerCase();
    const redirectTo = `${SITE_URL}/login?role=driver&fleet_invite=1`;
    const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, { data: { role: "driver", full_name: roster.full_name, phone: roster.phone ?? "", fleet_business_id: businessId, fleet_roster_id: roster.id }, redirectTo });
    if (!inviteError) return json({ ok: true, email_sent: true, invited_user_id: inviteData.user?.id ?? null, message: `Invitation email sent to ${email}.` });
    const message = inviteError.message.toLowerCase();
    const alreadyExists = message.includes("already") || message.includes("registered") || message.includes("exists");
    if (!alreadyExists) { console.error("Fleet driver invite failed:", inviteError.message); return json({ error: `MoveZW could not send the invitation email: ${inviteError.message}` }, 502); }
    const { data: users, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) throw listError;
    const existing = users.users.find((item) => item.email?.toLowerCase() === email);
    if (!existing) return json({ error: "A MoveZW account with this email already exists. Ask the driver to sign in with this address." }, 409);
    const { data: membership } = await admin.from("account_memberships").select("role").eq("user_id", existing.id).eq("role", "driver").maybeSingle();
    if (membership) {
      const { error: linkError } = await admin.from("fleet_driver_roster").update({ linked_user_id: existing.id, status: "active", updated_at: new Date().toISOString() }).eq("id", roster.id).is("linked_user_id", null);
      if (linkError) throw linkError;
      await admin.from("notifications").insert({ user_id: existing.id, type: "fleet_driver_invitation", title: "Fleet invitation received", message: "You have been added to a fleet roster. Open MoveZW to view your fleet assignment.", link: "/driver" });
      return json({ ok: true, email_sent: false, linked: true, message: "This email already belongs to a MoveZW Driver account. The fleet link and an in-app notification have been added." });
    }
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) return json({ error: "This email already has a MoveZW account. The driver must sign in and activate a Driver account first; then the fleet link can be completed." }, 409);
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } });
    if (linkError || !linkData.properties?.action_link) throw linkError ?? new Error("Could not generate a secure sign-in link.");
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1e2f5e"><h2>MoveZW Fleet Driver Invitation</h2><p>Hello ${escapeHtml(roster.full_name)},</p><p>You have been invited to join a fleet on MoveZW. Open the secure link below, sign in with this email address, and follow the Driver account prompts to connect your profile.</p><p><a href="${linkData.properties.action_link}" style="display:inline-block;padding:12px 20px;background:#2363d8;color:#fff;text-decoration:none;border-radius:8px">Open MoveZW invitation</a></p><p>If you were not expecting this invitation, you can ignore this email.</p><p>MoveZW · Chinyakata Company</p></div>`;
    const mailResponse = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: Deno.env.get("FLEET_INVITE_FROM") ?? "MoveZW <noreply@movezw.co.zw>", to: [email], subject: "You have been invited to join a MoveZW fleet", html }) });
    if (!mailResponse.ok) { console.error("Resend fleet invitation failed:", await mailResponse.text()); return json({ error: "The email provider rejected the fleet invitation. Check the configured sender domain and try again." }, 502); }
    return json({ ok: true, email_sent: true, message: `Invitation email sent to ${email}.` });
  } catch (error) { console.error("Fleet driver invitation error:", error); return json({ error: error instanceof Error ? error.message : "Unexpected invitation error." }, 500); }
});
