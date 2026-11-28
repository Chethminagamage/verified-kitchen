/** Public Storage bucket for kitchen banners and dish photos. */
export const MEDIA_BUCKET = "kitchen-media";

/** Public URL of a file in the media bucket (the database stores only the path). */
export function mediaUrl(supabaseUrl: string, path: string | null): string | null {
  if (!path) return null;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/${MEDIA_BUCKET}/${encoded}`;
}
