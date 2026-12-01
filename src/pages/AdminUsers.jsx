import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/api/supabaseClient";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Users, Loader2, Search, Ban, CheckCircle2, Pencil, Check, X, MessageCircle, Trash2, AlertTriangle, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/use-toast";
import { getOrCreateAdminConversation } from "@/lib/messaging";
import { deleteAccount } from "@/lib/account";
import ConfirmDialog from "@/components/shared/ConfirmDialog";

function escapeVCard(value = "") {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function exportDriverContacts(drivers) {
  const contacts = drivers.filter((driver) =>
    driver.role === "driver" && driver.phone && !driver.deleted_at
  );
  if (!contacts.length) {
    toast({ title: "No driver phone numbers available", description: "There are no active driver records with a phone number to export." });
    return;
  }

  const cards = contacts.map((driver) => {
    const fullName = String(driver.full_name || "MoveZW Driver").trim();
    const vehicleType = String(
      driver.vehicle_type || driver.vehicle_category || driver.capacity_tonnes && `${driver.capacity_tonnes} tonne` || "Vehicle type not recorded"
    ).trim();
    const displayName = escapeVCard(`${fullName} - ${vehicleType}`);
    const name = escapeVCard(fullName);
    const phone = String(driver.phone).trim().replace(/[\r\n]/g, "");
    const email = driver.email ? `EMAIL;TYPE=INTERNET:${escapeVCard(driver.email)}` : "";
    return [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN:${displayName}`,
      // Put the size in both FN and N because some phone contact apps use N as the display name.
      `N:${displayName};;;;`,
      `TEL;TYPE=CELL,VOICE:${phone}`,
      email,
      "ORG:MoveZW",
      `NOTE:Vehicle type: ${escapeVCard(vehicleType)}`,
      "END:VCARD",
    ].filter(Boolean).join("\r\n");
  });

  const file = new Blob(["\uFEFF", cards.join("\r\n") + "\r\n"], { type: "text/vcard;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `MoveZW-Driver-Contacts-${new Date().toISOString().slice(0, 10)}.vcf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast({
    title: "Driver contacts exported",
    description: `${contacts.length} driver contact${contacts.length === 1 ? "" : "s"} saved with each driver's name and vehicle type. Open the .vcf file on your phone and choose Add all contacts.`,
  });
}

export default function AdminUsers() {
  const { user: admin } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState(null);
  const [q, setQ] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [messaging, setMessaging] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [confirmEmailTarget, setConfirmEmailTarget] = useState(null);
  const [confirmingEmailId, setConfirmingEmailId] = useState(null);

  const load = () => {
    Promise.all([
      supabase.rpc("admin_user_directory"),
      supabase.from("driver_profiles").select("user_id, vehicle_type, capacity_tonnes"),
    ]).then(([directoryResult, driverResult]) => {
      const { data, error } = directoryResult;
      if (error) { console.error("Failed to load users:", error); return; }
      if (driverResult.error) console.error("Could not load driver vehicle details:", driverResult.error);
      const driverDetails = new Map((driverResult.data || []).map((profile) => [profile.user_id, profile]));
      setUsers((data || []).map((user) => {
        if (user.role !== "driver") return user;
        const details = driverDetails.get(user.id);
        return {
          ...user,
          vehicle_type: details?.vehicle_type || user.vehicle_type || (
            details?.capacity_tonnes ? `${details.capacity_tonnes} tonne` : user.vehicle_type
          ),
        };
      }));
    });
  };

  useEffect(() => {
    load();
    const channel=supabase.channel("admin-user-directory").on("postgres_changes",{event:"INSERT",schema:"public",table:"notifications"},load).subscribe();
    const timer=setInterval(load,15000);
    return()=>{clearInterval(timer);void supabase.removeChannel(channel);};
  }, []);

  const toggleSuspend = async (u) => {
    try {
      const { error } = await supabase.from("profiles").update({ is_suspended: !u.is_suspended }).eq("id", u.id);
      if (error) throw error;
      toast({ title: u.is_suspended ? "User reactivated" : "User suspended" });
      load();
    } catch (e) {
      toast({ title: "Action failed", description: e.message, variant: "destructive" });
    }
  };

  const messageUser = async (u) => {
    setMessaging(u.id);
    try {
      const conv = await getOrCreateAdminConversation({
        adminId: admin.id,
        adminName: admin.full_name || "MoveZW Admin",
        userId: u.id,
        userName: u.full_name || (u.role === "driver" ? "Driver" : "Customer"),
      });
      navigate(`/chat/${conv.id}`);
    } catch (e) {
      toast({ title: "Could not open chat", description: e.message, variant: "destructive" });
    } finally {
      setMessaging(null);
    }
  };

  const startEdit = (u) => {
    setEditingId(u.id);
    setEditName(u.full_name || "");
    setEditPhone(u.phone || "");
  };

  const saveEdit = async (u) => {
    setSaving(true);
    try {
      const { error } = await supabase.from("profiles").update({ full_name: editName.trim(), phone: editPhone.trim() }).eq("id", u.id);
      if (error) throw error;
      toast({ title: "User updated" });
      setEditingId(null);
      load();
    } catch (e) {
      toast({ title: "Could not update user", description: e.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const closeDeleteDialog = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteConfirmText("");
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteConfirmText !== "DELETE") return;
    setDeleting(true);
    try {
      const result = await deleteAccount(deleteTarget.id);
      toast({
        title: "Account deleted",
        description: result?.mode === "scrubbed"
          ? "Login access and personal information were removed; required job history was retained."
          : "The account was permanently removed.",
      });
      setDeleteTarget(null);
      setDeleteConfirmText("");
      load();
    } catch (e) {
      toast({ title: "Could not delete account", description: e.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const confirmDriverEmail = async (target) => {
    if (!target) return;
    setConfirmingEmailId(target.id);
    try {
      const { data, error } = await supabase.functions.invoke("admin-confirm-email", {
        body: { targetUserId: target.id },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({
        title: data?.alreadyConfirmed ? "Email already confirmed" : "Driver email confirmed",
        description: data?.alreadyConfirmed
          ? `${target.full_name || "This driver"} can already log in.`
          : `${target.full_name || "The driver"} can now log in without opening an email link.`,
      });
    } catch (e) {
      toast({ title: "Could not confirm email", description: e.message, variant: "destructive" });
    } finally {
      setConfirmingEmailId(null);
    }
  };

  const filtered = (users || []).filter((u) =>
    !q || (u.full_name || "").toLowerCase().includes(q.toLowerCase()) || (u.phone || "").toLowerCase().includes(q.toLowerCase())
  );

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between mb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight mb-1">User management</h1>
          <p className="text-sm text-muted-foreground">All customers and drivers on MoveZW.</p>
        </div>
        <Button
          onClick={() => exportDriverContacts(users || [])}
          disabled={users === null || !(users || []).some((u) => u.role === "driver" && u.phone && !u.deleted_at)}
          className="shrink-0"
        >
          <Download className="w-4 h-4 mr-2" />
          Export driver contacts
        </Button>
      </div>

      <div className="relative mb-5 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name or phone..."
          className="w-full h-10 pl-10 pr-3 rounded-xl border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
        />
      </div>

      {users === null ? (
        <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 text-primary animate-spin" /></div>
      ) : filtered.length === 0 ? (
        <div className="bg-card rounded-2xl border border-border py-16 text-center">
          <Users className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm text-muted-foreground">No users found.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((u) => (
            <div key={u.id} className="bg-card rounded-2xl border border-border p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-semibold shrink-0">
                  {(u.full_name || u.email || "?").charAt(0).toUpperCase()}
                </div>
                {editingId === u.id ? (
                  <div className="flex-1 min-w-0 space-y-2">
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Full name"
                      className="w-full h-9 px-3 rounded-lg border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <input
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="Phone"
                      className="w-full h-9 px-3 rounded-lg border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                ) : (
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold truncate">{u.full_name || "Unnamed"}</p>
                      {u.role === "driver" && <p className="text-xs text-muted-foreground break-all">{u.email} · {u.email_confirmed_at ? "Email confirmed" : "Email pending"}</p>}
                      <span className={cn(
                        "text-[10px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0",
                        u.role === "admin" ? "bg-purple-100 text-purple-700" : u.role === "driver" ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-700"
                      )}>{u.role || "customer"}</span>
                      {u.deleted_at ? (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 shrink-0">Deleted</span>
                      ) : u.is_suspended && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-100 text-red-700 shrink-0">Suspended</span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">{u.phone || "No phone on file"}</p>
                  </div>
                )}
              </div>
              <div className="flex gap-2 flex-wrap sm:shrink-0 sm:justify-end">
                {editingId === u.id ? (
                  <>
                    <Button size="sm" onClick={() => saveEdit(u)} disabled={saving}>
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setEditingId(null)} disabled={saving}>
                      <X className="w-4 h-4" />
                    </Button>
                  </>
                ) : u.deleted_at ? (
                  <p className="text-xs text-muted-foreground italic">Account deleted by user</p>
                ) : (
                  <>
                    <Button size="sm" variant="outline" onClick={() => messageUser(u)} disabled={messaging === u.id} title="Message this user">
                      {messaging === u.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => startEdit(u)}>
                      <Pencil className="w-4 h-4" />
                    </Button>
                    {u.role === "driver" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setConfirmEmailTarget(u)}
                        disabled={confirmingEmailId === u.id || Boolean(u.email_confirmed_at)}
                        className="text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                        title={u.email_confirmed_at ? "Driver email already confirmed" : "Confirm this driver’s email"}
                      >
                        {confirmingEmailId === u.id
                          ? <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                          : <CheckCircle2 className="w-4 h-4 mr-1" />}
                        {u.email_confirmed_at ? "Email confirmed" : "Confirm email"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggleSuspend(u)}
                      className={cn(u.is_suspended ? "text-emerald-600 border-emerald-300 hover:bg-emerald-50" : "text-destructive border-destructive/30 hover:bg-destructive/5")}
                    >
                      {u.is_suspended ? <><CheckCircle2 className="w-4 h-4 mr-1" />Reactivate</> : <><Ban className="w-4 h-4 mr-1" />Suspend</>}
                    </Button>
                    {u.id !== admin?.id && u.role !== "admin" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDeleteTarget(u)}
                        className="text-destructive border-destructive/30 hover:bg-destructive/5"
                        title="Delete this account"
                      >
                        <Trash2 className="w-4 h-4 mr-1" />Delete
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={closeDeleteDialog} />
          <div className="relative bg-card border border-border rounded-2xl card-shadow-lg p-5 w-full max-w-md" role="alertdialog" aria-modal="true" aria-labelledby="admin-delete-title">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-destructive/10 text-destructive flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h2 id="admin-delete-title" className="font-semibold">Delete {deleteTarget.full_name || "this user"}?</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  This permanently revokes login and removes personal information. Accounts with active deliveries, wallet funds, or a business fleet cannot be deleted.
                </p>
              </div>
            </div>
            <label className="block text-sm font-medium mt-5" htmlFor="admin-delete-confirm">
              Type <span className="font-bold">DELETE</span> to confirm
            </label>
            <input
              id="admin-delete-confirm"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              disabled={deleting}
              autoFocus
              className="w-full h-10 mt-2 px-3 rounded-xl border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-destructive/20"
            />
            <div className="flex justify-end gap-2 mt-5">
              <Button variant="ghost" size="sm" onClick={closeDeleteDialog} disabled={deleting}>Cancel</Button>
              <Button variant="destructive" size="sm" onClick={confirmDelete} disabled={deleting || deleteConfirmText !== "DELETE"}>
                {deleting ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Trash2 className="w-4 h-4 mr-1" />}
                Delete account
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmEmailTarget)}
        onClose={() => setConfirmEmailTarget(null)}
        onConfirm={() => confirmDriverEmail(confirmEmailTarget)}
        title={`Confirm ${confirmEmailTarget?.full_name || "this driver's"} email?`}
        description="This bypasses the email verification link and immediately allows this driver to log in. Only use it after verifying that the email belongs to the driver."
        confirmText="Confirm email"
      />
    </div>
  );
}
