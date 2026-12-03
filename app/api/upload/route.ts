import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { db } from "@/db";
import { media } from "@/db/schema";
import { diffSnapshots, mediaSnapshot, recordHistory } from "@/lib/history-log";
import { buildKey, getStorage, UPLOAD_LIMITS, type UploadKind } from "@/lib/storage";

/**
 * POST multipart/form-data { file, kind: "image" | "video" }
 * Returns { url, key, contentType, size }.
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Invalid form data" }, { status: 400 });
  }

  const kind = form.get("kind");
  const file = form.get("file");
  if ((kind !== "image" && kind !== "video") || !(file instanceof File)) {
    return Response.json({ error: "Missing file or kind" }, { status: 400 });
  }

  const limits = UPLOAD_LIMITS[kind as UploadKind];
  const ext = limits.mimeTypes[file.type];
  if (!ext) {
    return Response.json({ error: "Unsupported file type", code: "invalid_type" }, { status: 415 });
  }
  if (file.size > limits.maxBytes) {
    return Response.json(
      { error: "File too large", code: "too_large", maxBytes: limits.maxBytes },
      { status: 413 },
    );
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const stored = await getStorage().put(buildKey(kind as UploadKind, ext), data, file.type);
  // Every upload is registered in the media library so it can be reused by other products.
  const [row] = await db
    .insert(media)
    .values({ kind, key: stored.key, url: stored.url, fileName: file.name || null, contentType: file.type, size: stored.size })
    .returning({ id: media.id });
  await recordHistory({
    action: "media.upload",
    actor: session.user,
    target: { type: "media", id: row.id, label: file.name || stored.key },
    changes: diffSnapshots({}, mediaSnapshot({ kind, fileName: file.name || null, contentType: file.type, size: stored.size, url: stored.url })),
  });
  return Response.json({ ...stored, id: row.id }, { status: 201 });
}
