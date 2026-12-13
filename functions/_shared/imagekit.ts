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

export async function validateAndUploadPhoto(photo: File | null, privateKey: string): Promise<{ imageUrl: string | null; error?: string }> {
  if (!photo || photo.size <= 0) {
    return { imageUrl: null };
  }
  if (photo.size > 5 * 1024 * 1024) {
    return { imageUrl: null, error: "Image exceeds 5MB limit" };
  }
  const type = photo.type;
  if (type !== "image/jpeg" && type !== "image/png") {
    return { imageUrl: null, error: "Only JPG and PNG images are allowed" };
  }

  const fileExtension = type === "image/jpeg" ? "jpg" : "png";
  const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExtension}`;
  const imageUrl = await uploadToImageKit(photo, fileName, privateKey);
  return { imageUrl };
}
