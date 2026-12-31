import { supabase } from "@/api/supabaseClient";

// National ID, driver's licence, vehicle registration — real government ID
// documents, so these live in a private bucket (verification-docs), unlike
// profile pictures/cargo photos which stay in the public "documents" bucket
// since those need to be broadly viewable (a customer evaluating a driver's
// offer, other drivers browsing an open request). Stores the bare object
// path, not a public URL — there isn't one, the bucket is private — and
// resolves to a short-lived signed URL only when actually viewed.
export async function uploadVerificationDocument(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a JPG, PNG or WebP image under 5 MB.");
  }
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.id) throw new Error("Sign in before uploading verification documents.");
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${user.id}/verification/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("verification-docs").upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;
  return path;
}

export async function getVerificationDocSignedUrl(path, expirySeconds = 3600) {
  const { data, error } = await supabase.storage.from("verification-docs").createSignedUrl(path, expirySeconds);
  if (error) throw error;
  return data.signedUrl;
}
