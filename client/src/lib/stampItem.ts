// Adds the watermark to one of Travis's videos waiting in Video Que (status 'stamping'): opens it, records it
// with the logo in this browser, saves that copy to the private bucket and puts it in the item's place.

import { supabase } from "./supabase";
import { callApi } from "./adminApi";
import { measureDuration, stampFilm } from "../components/micro-drama/finishEngine";
import { watermarkNote, type WatermarkChoice } from "./watermark";

const BUCKET = "hub-videos";
const safeName = (name: string) => name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);

// Returns a line saying which logo went on, or "" when the video no longer needed one.
export async function stampItem(itemId: string, canvas: HTMLCanvasElement, onStage: (text: string) => void): Promise<string> {
  onStage("Opening the video…");
  const { data: item, error } = await supabase.from("video_hub_items").select("id,title,status,storage_path,watermark").eq("id", itemId).single();
  if (error || !item) throw new Error(error?.message || "That video is no longer in Video Que.");
  if (item.status !== "stamping") return "";
  const choice = item.watermark as WatermarkChoice;
  const original = await supabase.storage.from(BUCKET).download(item.storage_path);
  if (original.error || !original.data) throw new Error(original.error?.message || "The video could not be opened.");

  const film = await stampFilm(original.data, choice, canvas, {
    onStage,
    onProgress: (t, total) => onStage(`Adding your logo: ${Math.floor(t)} of ${Math.round(total)} seconds. Keep this tab open and on screen.`),
  });
  onStage("Checking the new copy…");
  const seconds = await measureDuration(film.blob);
  if (Math.abs(seconds - film.seconds) > 1) throw new Error("The copy with the logo did not come out the same length, so it was not saved. Try again.");

  onStage("Saving the video with your logo…");
  const ext = film.mime === "video/mp4" ? "mp4" : "webm";
  const path = `${new Date().getFullYear()}/${crypto.randomUUID()}-${safeName(item.title)}.${ext}`;
  const up = await supabase.storage.from(BUCKET).upload(path, film.blob, { contentType: film.mime });
  if (up.error) throw new Error(`The video with the logo could not be saved: ${up.error.message}`);
  const r = await callApi("/api/hub-watermark", {
    method: "POST",
    body: { action: "stamped", item_id: itemId, storage_path: path, logo: film.logo, length_seconds: seconds, file_size_bytes: film.blob.size, mime_type: film.mime },
  });
  if (!r.ok) {
    await supabase.storage.from(BUCKET).remove([path]);
    throw new Error(r.body?.error || `The video with the logo could not be recorded (${r.status}).`);
  }
  return watermarkNote(film.logo, choice);
}
