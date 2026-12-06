// Joins the clips of a longer Higgsfield video into one film, in the browser, with the Micro Drama Studio's film maker.
// api/hub-higgsfield.ts keeps where each clip stands on the Video Que item.

import { supabase } from "./supabase";
import { runFilm, type Plan } from "../components/micro-drama/finishEngine";
import type { WatermarkChoice } from "./watermark";

export interface HiggsPart { n: number; seconds: number; usd: number; status: string; clip_path?: string; error?: string | null }
export interface HiggsJob { resolution: string; parts: HiggsPart[] }

export function readHiggsJob(raw: string | null): HiggsJob | null {
  try {
    const j = JSON.parse(raw || "");
    return j && Array.isArray(j.parts) ? (j as HiggsJob) : null;
  } catch { return null; }
}

function probe(url: string, n: number): Promise<{ width: number; height: number; seconds: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous"; v.preload = "metadata";
    v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight, seconds: v.duration });
    v.onerror = () => reject(new Error(`Clip ${n} could not be loaded into the browser.`));
    v.src = url;
  });
}

const even = (n: number) => Math.round(n / 2) * 2;

export async function joinParts(
  job: HiggsJob, canvas: HTMLCanvasElement, onStage: (text: string) => void, watermark?: WatermarkChoice
): Promise<{ blob: Blob; mime: string; seconds: number; silent: number[]; logo: "white" | "gold" | null }> {
  const parts = [...job.parts].sort((a, b) => a.n - b.n);
  if (parts.some(p => !p.clip_path)) throw new Error("A clip is missing, so the video cannot be joined.");
  onStage("Opening the clips…");
  const clips = await Promise.all(parts.map(async p => {
    const { data, error } = await supabase.storage.from("hub-videos").createSignedUrl(p.clip_path!, 3600);
    if (error || !data) throw new Error(error?.message || `Clip ${p.n} could not be opened.`);
    return { n: p.n, url: data.signedUrl, ...(await probe(data.signedUrl, p.n)) };
  }));
  const plan: Plan = {
    segs: clips.map(c => ({
      sceneId: String(c.n), position: c.n, clipUrl: c.url, inS: 0, outS: c.seconds,
      audioUrl: null, audioSeconds: null, lines: [], clipSound: true,
    })),
    musicUrl: null, width: even(clips[0].width), height: even(clips[0].height), fps: 30,
    endcard: { on: false, cta: "", website: "", seconds: 0, logoUrl: null }, captions: false, watermark,
  };
  const out = await runFilm(plan, canvas, {
    record: true, onStage,
    onProgress: (t, total) => onStage(`Joining: ${Math.floor(t)} of ${Math.round(total)} seconds. Keep this tab open and on screen.`),
  });
  if (!out.blob || !out.mime) throw new Error("The browser did not produce a video.");
  return { blob: out.blob, mime: out.mime, seconds: out.seconds, silent: out.noClipSound, logo: out.logo };
}
