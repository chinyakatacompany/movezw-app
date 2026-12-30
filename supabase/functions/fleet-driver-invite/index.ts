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
    if (authError || !caller) return json({ error: "Sign in to invite a fleet driver." }, 401);

    const body = await req.json().catch(() => ({}));
    const businessId = typeof body.business_id === "string" ? body.business_id : "";
    const rosterId = typeof body.roster_id === "string" ? body.roster_id : "";
    if (!businessId || !rosterId) return json({ error: "Business and driver record are required." }, 400);

    const { data: canManage, error: accessError } = await callerClient.rpc("fleet_business_access", {
      p_business_id: businessId, p_require_active: true,
    });
    if (accessError || canManage !== true) return json({ error: "You are not authorised to invite drivers for this fleet." }, 403);

    const key = serviceKey();
    if (!key) return json({ error: "The secure invitation service is not configured." }, 500);
    const admin = createClient(SUPABASE_URL, key);
    const { data: roster, error: rosterError } = await admin.from("fleet_driver_roster")
      .select("id,business_id,full_name,phone,invite_email,linked_user_id,status")
      .eq("id", rosterId).eq("business_id", businessId).maybeSingle();
    if (rosterError) throw rosterError;
    if (!roster) return json({ error: "The fleet driver record could not be found." }, 404);
    if (!roster.invite_email) return json({ error: "Add an email address before sending an invitation." }, 400);
    if (roster.linked_user_id) return json({ ok: true, email_sent: false, linked: true, message: "This driver is already linked to a MoveZW account." });
    if (roster.status !== "invited") return json({ error: "Only an invited roster record can receive an invitation." }, 409);

    const email = roster.invite_email.trim().toLowerCase();
    const token = createToken();
    const tokenHash = await hashToken(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { error: tokenError } = await admin.from("fleet_driver_roster").update({
      invite_token_hash: tokenHash,
      invite_expires_at: expiresAt,
      invite_sent_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", roster.id).eq("business_id", businessId).eq("status", "invited").is("linked_user_id", null);
    if (tokenError) throw tokenError;

    const newUserRedirect = `${SITE_URL}/login?role=driver`;
    const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { role: "driver", full_name: roster.full_name, phone: roster.phone ?? "", fleet_invite_token: token },
      redirectTo: newUserRedirect,
    });
    if (!inviteError) {
      return json({ ok: true, email_sent: true, invited_user_id: inviteData.user?.id ?? null,
        message: `Invitation email sent to ${email}. The link expires in seven days.` });
    }

    const message = inviteError.message.toLowerCase();
    const alreadyExists = message.includes("already") || message.includes("registered") || message.includes("exists");
    if (!alreadyExists) {
      console.error("Fleet driver invite failed:", inviteError.message);
      return json({ error: `MoveZW could not send the invitation email: ${inviteError.message}` }, 502);
    }

    const { data: users, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) throw listError;
    const existing = users.users.find((item) => item.email?.toLowerCase() === email);
    if (!existing) return json({ error: "A MoveZW account with this email already exists. Ask the driver to sign in using this address." }, 409);

    const { data: driverMembership, error: membershipError } = await admin.from("account_memberships")
      .select("role").eq("user_id", existing.id).eq("role", "driver").maybeSingle();
    if (membershipError) throw membershipError;
    if (driverMembership && existing.email_confirmed_at) {
      const { data: linkedRow, error: directLinkError } = await admin.from("fleet_driver_roster")
        .update({
          linked_user_id: existing.id,
          status: "active",
          invite_accepted_at: new Date().toISOString(),
          invite_token_hash: null,
          invite_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", roster.id).eq("business_id", businessId)
        .eq("invite_email", email).eq("status", "invited")
        .is("linked_user_id", null).select("id").maybeSingle();
      if (directLinkError) throw directLinkError;
      if (!linkedRow) return json({ error: "This invitation has already been accepted or the roster record changed. Refresh the fleet driver list." }, 409);
      const { error: notificationError } = await admin.from("notifications").insert({
        user_id: existing.id,
        type: "fleet_driver_invitation",
        title: "Fleet invitation received",
        message: "A fleet manager has added your confirmed Driver account to their fleet roster.",
        link: "/driver",
      });
      if (notificationError) throw notificationError;
      return json({ ok: true, email_sent: false, linked: true, message: "This confirmed Driver account has been securely linked to the invited fleet and notified in MoveZW." });
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      return json({ error: "This email already has a MoveZW account. The invitation email provider is not configured, so no link was sent. Please contact MoveZW support." }, 503);
    }

    const redirectTo = `${SITE_URL}/register?role=driver&fleet_invite=${encodeURIComponent(token)}`;
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink", email, options: { redirectTo },
    });
    if (linkError || !linkData.properties?.action_link) throw linkError ?? new Error("Could not generate a secure sign-in link.");

    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1e2f5e">
      <h2>MoveZW Fleet Driver Invitation</h2>
      <p>Hello ${escapeHtml(roster.full_name)},</p>
      <p>You have been invited to join a fleet on MoveZW. Open this secure sign-in link to accept the invitation. It is valid for seven days and is tied to this fleet and your invited email address.</p>
      <p><a href="${linkData.properties.action_link}" style="display:inline-block;padding:12px 20px;background:#2363d8;color:#fff;text-decoration:none;border-radius:8px">Accept fleet invitation</a></p>
      <p>If you were not expecting this invitation, you can ignore this email.</p><p>MoveZW · Chinyakata Company</p></div>`;
    const mailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: Deno.env.get("FLEET_INVITE_FROM") ?? "MoveZW <noreply@movezw.co.zw>",
        to: [email], subject: "You have been invited to join a MoveZW fleet", html,
      }),
    });
    if (!mailResponse.ok) {
      console.error("Resend fleet invitation failed:", await mailResponse.text());
      return json({ error: "The email provider rejected the fleet invitation. Check the configured sender domain and try again." }, 502);
    }
    return json({ ok: true, email_sent: true, message: `Invitation email sent to ${email}. The link expires in seven days.` });
  } catch (error) {
    console.error("Fleet driver invitation error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected invitation error." }, 500);
  }
});
