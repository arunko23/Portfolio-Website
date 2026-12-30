/**
 * Upload a file to ImageKit using their server-side upload REST API.
 * Docs: https://docs.imagekit.io/api-reference/upload-file-api/server-side-file-upload
 */
export async function uploadToImageKit(
  file: File,
  fileName: string,
  privateKey: string,
  folder: string = "maplocate"
): Promise<string> {
  const body = new FormData();
  body.append("file", file, fileName);
  body.append("fileName", fileName);
  body.append("folder", folder);
  body.append("useUniqueFileName", "false");

  const credentials = btoa(`${privateKey}:`);

  const response = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
    },
    body,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`ImageKit upload failed (${response.status}): ${errorText}`);
  }

  const result = (await response.json()) as { url: string };
  return result.url;
}

export const MAX_HAZARD_PHOTOS = 10;

export function parseImageUrls(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = String(raw).trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((u) => (typeof u === "string" ? u.trim() : ""))
          .filter((u) => u.length > 0 && /^https?:\/\//i.test(u));
      }
    } catch {
      // Fallback to treating raw value as a single URL if malformed
    }
  }
  return [trimmed];
}

export function serializeImageUrls(urls: string[]): string | null {
  const clean = urls.map((u) => String(u || "").trim()).filter(Boolean);
  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0];
  return JSON.stringify(clean);
}

export async function validateAndUploadPhotos(
  photos: File[],
  privateKey: string,
  maxAllowed: number = MAX_HAZARD_PHOTOS
): Promise<{ imageUrls: string[]; error?: string }> {
  const validFiles = photos.filter((f): f is File => Boolean(f && typeof f === "object" && "size" in f && f.size > 0));
  if (validFiles.length === 0) {
    return { imageUrls: [] };
  }
  if (validFiles.length > maxAllowed) {
    return { imageUrls: [], error: `Maximum ${maxAllowed} photos allowed` };
  }
  for (const photo of validFiles) {
    if (photo.size > 5 * 1024 * 1024) {
      return { imageUrls: [], error: "Each image must be under 5MB" };
    }
    const type = photo.type;
    if (type !== "image/jpeg" && type !== "image/png") {
      return { imageUrls: [], error: "Only JPG and PNG images are allowed" };
    }
  }

  const imageUrls = await Promise.all(
    validFiles.map((photo, idx) => {
      const fileExtension = photo.type === "image/jpeg" ? "jpg" : "png";
      const fileName = `${Date.now()}-${idx}-${Math.random().toString(36).substring(7)}.${fileExtension}`;
      return uploadToImageKit(photo, fileName, privateKey);
    })
  );
  return { imageUrls };
}

export async function validateAndUploadPhoto(photo: File | null, privateKey: string): Promise<{ imageUrl: string | null; error?: string }> {
  if (!photo || photo.size <= 0) {
    return { imageUrl: null };
  }
  const res = await validateAndUploadPhotos([photo], privateKey, 1);
  if (res.error) {
    return { imageUrl: null, error: res.error };
  }
  return { imageUrl: res.imageUrls[0] || null };
}
