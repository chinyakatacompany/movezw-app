import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://www.movezw.co.zw").replace(/\/$/, "");
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function serviceKey() {
  if (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}")?.default ?? ""; }
  catch { return ""; }
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
function createToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const callerClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authorization } } });
    const { data: { user: caller }, error: authError } = await callerClient.auth.getUser();
    if (authError || !caller) return json({ error: "Sign in to register a fleet driver." }, 401);

    const body = await req.json().catch(() => ({}));
    const businessId = typeof body.business_id === "string" ? body.business_id : "";
    const rosterId = typeof body.roster_id === "string" ? body.roster_id : "";
    const channel = body.channel === "email" ? "email" : "link";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (!businessId) return json({ error: "A fleet account is required." }, 400);
    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: "Enter the driver's email address to send an invitation." }, 400);
    }
    if (body.channel !== "email" && phone && !/^\+?[0-9\s()-]{8,20}$/.test(phone)) {
      return json({ error: "Enter a valid WhatsApp phone number, including country code." }, 400);
    }

    const { data: canManage, error: accessError } = await callerClient.rpc("fleet_business_access", {
      p_business_id: businessId, p_require_active: true,
    });
    if (accessError || canManage !== true) return json({ error: "You are not authorised to invite drivers for this fleet." }, 403);

    const key = serviceKey();
    if (!key) return json({ error: "The secure invitation service is not configured." }, 500);
    const admin = createClient(SUPABASE_URL, key);
    const token = createToken();
    const tokenHash = await hashToken(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // Create an invitation-only roster placeholder. It cannot be assigned or
    // receive jobs: status stays 'invited' and linked_user_id stays null.
    let rosterIdToUse = rosterId;
    let createdNewRoster = false;
    if (rosterId) {
      const { data: existingRoster, error: existingRosterError } = await admin.from("fleet_driver_roster")
        .select("id,business_id,invite_email,phone,invited_user_id,linked_user_id,status")
        .eq("id", rosterId).eq("business_id", businessId).maybeSingle();
      if (existingRosterError) throw existingRosterError;
      if (!existingRoster) return json({ error: "The fleet invitation record could not be found." }, 404);
      if (existingRoster.invited_user_id || existingRoster.linked_user_id) return json({ error: "This driver has already accepted the invitation and is awaiting or has completed admin verification." }, 409);
      if (existingRoster.status !== "invited") return json({ error: "Only pending fleet invitations can be resent." }, 409);
      if (email && existingRoster.invite_email && existingRoster.invite_email.toLowerCase() !== email) return json({ error: "The resend email must match the email on the original invitation." }, 409);
      const { error: updateError } = await admin.from("fleet_driver_roster").update({
        invite_email: email || existingRoster.invite_email,
        phone: phone || existingRoster.phone,
        invite_token_hash: tokenHash,
        invite_expires_at: expiresAt,
        invite_sent_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", rosterId).eq("business_id", businessId);
      if (updateError) throw updateError;
    } else {
      const { data: createdRoster, error: rosterError } = await admin.from("fleet_driver_roster").insert({
        business_id: businessId,
        owner_id: caller.id,
        full_name: "Pending driver registration",
        phone: phone || null,
        invite_email: email || null,
        vehicle_type: "Pickup",
        status: "invited",
        invite_token_hash: tokenHash,
        invite_expires_at: expiresAt,
        invite_sent_at: new Date().toISOString(),
      }).select("id").single();
      if (rosterError) throw rosterError;
      rosterIdToUse = createdRoster.id;
      createdNewRoster = true;
    }

    const inviteUrl = `${SITE_URL}/register?role=driver&fleet_invite=${encodeURIComponent(token)}`;
    if (channel === "link") {
      return json({ ok: true, invite_url: inviteUrl, expires_at: expiresAt, message: "Fleet-specific registration link created. The driver must complete registration and documents, then receive approval from the fleet manager. MoveZW Admin may independently review and unapprove the driver if necessary." });
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      if (createdNewRoster) await admin.from("fleet_driver_roster").delete().eq("id", rosterIdToUse);
      return json({ error: "Email invitations are not configured. Use WhatsApp or copy the invitation link instead." }, 503);
    }

    // Existing accounts receive a secure sign-in link that returns to the
    // invitation form. New accounts receive the registration link itself.
    let deliveryUrl = inviteUrl;
    const { data: users, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) throw listError;
    const existing = users.users.find((item) => item.email?.toLowerCase() === email);
    if (existing) {
      const { data: magic, error: magicError } = await admin.auth.admin.generateLink({
        type: "magiclink", email,
        options: { redirectTo: inviteUrl },
      });
      if (magicError || !magic.properties?.action_link) throw magicError ?? new Error("Could not create a secure sign-in link.");
      deliveryUrl = magic.properties.action_link;
    }

    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1e2f5e">
      <h2>MoveZW Fleet Driver Invitation</h2>
      <p>You have been invited to register as a driver for a MoveZW fleet.</p>
      <p>Open the secure link below to create or access your Driver account, submit your National ID, driver's licence and profile photograph, and confirm your email.</p>
      <p><a href="${deliveryUrl}" style="display:inline-block;padding:12px 20px;background:#2363d8;color:#fff;text-decoration:none;border-radius:8px">Register as a fleet driver</a></p>
      <p>Your fleet manager reviews your application first. Once approved, your fleet membership becomes active. MoveZW Admin may independently review and unapprove your driver approval if necessary.</p>
      <p>This invitation expires in seven days. If you were not expecting it, ignore this email.</p><p>MoveZW · Chinyakata Company</p></div>`;
    const mailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: Deno.env.get("FLEET_INVITE_FROM") ?? "MoveZW <noreply@movezw.co.zw>",
        to: [email], subject: "Register as a MoveZW fleet driver", html,
      }),
    });
    if (!mailResponse.ok) {
      const detail = await mailResponse.text();
      console.error("Resend fleet invitation failed:", detail);
      if (createdNewRoster) await admin.from("fleet_driver_roster").delete().eq("id", rosterIdToUse);
      return json({ error: "The email provider rejected the invitation. Check the configured sender domain and try again." }, 502);
    }
    return json({ ok: true, email_sent: true, expires_at: expiresAt, message: `Driver registration invitation sent to ${email}. The fleet link activates after fleet manager approval. MoveZW Admin may independently review and unapprove the driver if necessary.` });
  } catch (error) {
    console.error("Fleet driver invitation error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected invitation error." }, 500);
  }
});
