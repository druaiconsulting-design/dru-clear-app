// The Finish step's film maker. It runs in the browser: the approved clips play in order on a canvas, each clip's own sound (when the scene's
// Sound switch is on), each scene's recording and the music play through the browser's audio, and (when rendering) the canvas and the audio are recorded into one MP4 (WebM where the browser cannot make MP4).
// With record off it is the free preview: the same thing plays on screen and nothing is saved.

import { brightness, logoBox, pickLogo, LOGO_URL, OPACITY, SAMPLES, type Corner, type WatermarkChoice } from "../../lib/watermark";

export interface Seg {
  sceneId: string; position: number; clipUrl: string; inS: number; outS: number;
  audioUrl: string | null; audioSeconds: number | null; lines: { speaker: string; text: string }[];
  clipSound?: boolean;
}
export interface EndCard { on: boolean; cta: string; website: string; seconds: number; logoUrl: string | null }
export interface Plan { segs: Seg[]; musicUrl: string | null; width: number; height: number; fps: number; endcard: EndCard; captions: boolean; watermark?: WatermarkChoice }
export interface Cue { start: number; end: number; text: string }

export const MUSIC_VOLUME = 0.25;
// A clip's own sound plays in full, or quietly underneath when the scene has its own recording.
export const CLIP_VOLUME_UNDER_RECORDING = 0.2;

export const segDur = (s: Seg) => Math.max(0.1, s.outS - s.inS);
export function segStarts(segs: Seg[]): number[] {
  const out: number[] = [];
  segs.reduce((t, s) => { out.push(t); return t + segDur(s); }, 0);
  return out;
}
export const totalOf = (segs: Seg[]) => segs.reduce((t, s) => t + segDur(s), 0);

// Output size from the shape text ("Vertical 9:16 (phones)", "1:1", "16:9"). Clips are made at 720p, so the short side is 720.
export function sizeFor(shape: string): { width: number; height: number } | null {
  if (/9\s*:\s*16/.test(shape)) return { width: 720, height: 1280 };
  if (/16\s*:\s*9/.test(shape)) return { width: 1280, height: 720 };
  if (/1\s*:\s*1/.test(shape)) return { width: 720, height: 720 };
  return null;
}

// Captions: each scene's spoken lines share the length of that scene's recording, in proportion to how many characters each line has.
export function buildCues(segs: Seg[]): Cue[] {
  const starts = segStarts(segs);
  const cues: Cue[] = [];
  segs.forEach((s, i) => {
    if (!s.lines.length || !s.audioUrl) return;
    const span = Math.min(segDur(s), s.audioSeconds ?? segDur(s));
    const chars = s.lines.reduce((n, l) => n + l.text.length, 0) || 1;
    let t = starts[i];
    for (const l of s.lines) {
      const d = span * (l.text.length / chars);
      cues.push({ start: t, end: t + d, text: l.text });
      t += d;
    }
  });
  return cues;
}

const stamp = (sec: number) => {
  const ms = Math.round(sec * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
};
export const toSrt = (cues: Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join("\n");

function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous"; v.muted = true; v.playsInline = true; v.preload = "auto";
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error("A clip could not be loaded into the browser."));
    v.src = url;
  });
}
function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise(resolve => {
    if (Math.abs(v.currentTime - t) < 0.02 && v.readyState >= 2) { resolve(); return; }
    const done = () => { v.removeEventListener("seeked", done); resolve(); };
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image(); img.crossOrigin = "anonymous";
    img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = url;
  });
}
async function decode(ctx: AudioContext, url: string): Promise<AudioBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`A recording could not be loaded (${r.status}).`);
  return ctx.decodeAudioData(await r.arrayBuffer());
}

// The sound inside a clip file. Gives null when the file has no sound the browser can read.
async function decodeClipSound(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`A clip's sound could not be loaded (${r.status}).`);
  const data = await r.arrayBuffer();
  try { return await ctx.decodeAudioData(data); } catch { return null; }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(test).width > maxW) { lines.push(cur); cur = w; } else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawCover(c: CanvasRenderingContext2D, v: HTMLVideoElement, W: number, H: number) {
  const vw = v.videoWidth || W, vh = v.videoHeight || H;
  const scale = Math.max(W / vw, H / vh);
  const w = vw * scale, h = vh * scale;
  c.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
}

function drawCaption(c: CanvasRenderingContext2D, text: string, W: number, H: number) {
  const size = Math.round(H * (W > H ? 0.06 : 0.036));
  c.font = `700 ${size}px Inter, Arial, sans-serif`;
  c.textAlign = "center"; c.textBaseline = "alphabetic"; c.lineJoin = "round";
  const lines = wrap(c, text, W * 0.86);
  const lh = size * 1.28;
  let y = H * 0.86 - (lines.length - 1) * lh;
  for (const ln of lines) {
    c.lineWidth = size * 0.28; c.strokeStyle = "rgba(0,0,0,0.9)"; c.strokeText(ln, W / 2, y);
    c.fillStyle = "#FFFFFF"; c.fillText(ln, W / 2, y);
    y += lh;
  }
}

function drawEndCard(c: CanvasRenderingContext2D, e: EndCard, logo: HTMLImageElement | null, alpha: number, W: number, H: number) {
  c.save();
  c.globalAlpha = alpha * 0.82; c.fillStyle = "#0A2342"; c.fillRect(0, 0, W, H);
  c.globalAlpha = alpha; c.textAlign = "center"; c.textBaseline = "alphabetic";
  let y = H * 0.2;
  if (logo) {
    const maxW = W * 0.5, maxH = H * 0.3;
    const s = Math.min(maxW / logo.width, maxH / logo.height);
    const w = logo.width * s, h = logo.height * s;
    c.drawImage(logo, (W - w) / 2, y, w, h);
    y += h + H * 0.06;
  } else y = H * 0.38;
  if (e.cta) {
    const size = Math.round(H * (W > H ? 0.075 : 0.042));
    c.font = `700 ${size}px "Playfair Display", Georgia, serif`; c.fillStyle = "#FFFFFF";
    const lines = wrap(c, e.cta, W * 0.82);
    for (const ln of lines) { y += size * 1.25; c.fillText(ln, W / 2, y); }
    y += size * 0.4;
  }
  if (e.website) {
    const size = Math.round(H * (W > H ? 0.06 : 0.034));
    c.font = `600 ${size}px Inter, Arial, sans-serif`; c.fillStyle = "#D4AF37";
    y += size * 1.4; c.fillText(e.website, W / 2, y);
  }
  c.restore();
}

// Automatic watermark: reads the logo's corner at several points spread over the whole film.
async function pickFromFilm(plan: Plan, videos: HTMLVideoElement[], starts: number[], total: number, corner: Corner): Promise<"white" | "gold"> {
  const { segs, width: W, height: H } = plan;
  const sheet = document.createElement("canvas");
  sheet.width = W; sheet.height = H;
  const c = sheet.getContext("2d", { willReadFrequently: true });
  if (!c) throw new Error("This browser could not look at the film for the watermark. Choose the white or gold logo.");
  const box = logoBox(corner, W, H);
  const seen: number[] = [];
  for (let k = 0; k < SAMPLES; k++) {
    const t = (total * (k + 0.5)) / SAMPLES;
    let i = 0;
    for (let n = 0; n < segs.length; n++) if (t >= starts[n]) i = n;
    const v = videos[i];
    const end = Number.isFinite(v.duration) && v.duration > 0 ? v.duration - 0.05 : segs[i].outS;
    await seekTo(v, Math.max(0, Math.min(segs[i].inS + (t - starts[i]), end)));
    c.fillStyle = "#000"; c.fillRect(0, 0, W, H);
    drawCover(c, v, W, H);
    seen.push(brightness(c.getImageData(box.x, box.y, box.w, box.h).data));
  }
  return pickLogo(seen);
}

// Puts the watermark on one finished video. The video plays once in the browser and is recorded with the logo drawn
// over it. Its sound is taken from the playback itself, so whatever the video plays is what the copy keeps.
export async function stampFilm(source: Blob, choice: WatermarkChoice, canvas: HTMLCanvasElement, opts: Pick<RunOptions, "onProgress" | "onStage" | "signal">): Promise<{ blob: Blob; mime: string; seconds: number; logo: "white" | "gold" }> {
  const mime = pickRecorderMime();
  if (!mime) throw new Error("This browser cannot record video. Use Chrome, Edge or Safari.");
  const left = "The tab left the screen, so the logo was not added. Keep this tab open and on screen, then try again.";
  if (document.hidden) throw new Error(left);
  opts.onStage?.("Opening the video…");
  const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
  const actx = new AC();
  const url = URL.createObjectURL(source);
  const cleanup: (() => void)[] = [() => { URL.revokeObjectURL(url); actx.close().catch(() => {}); }];
  try {
    const v = await loadVideo(url);
    const length = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : await measureDuration(source);
    if (!length || !v.videoWidth || !v.videoHeight) throw new Error("This video could not be read in the browser.");
    const W = Math.round(v.videoWidth / 2) * 2, H = Math.round(v.videoHeight / 2) * 2;
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext("2d");
    if (!c) throw new Error("This browser could not start the picture canvas.");

    let logo = choice.logo as "white" | "gold";
    if (choice.logo === "auto") {
      opts.onStage?.("Choosing the watermark…");
      const whole: Plan = {
        segs: [{ sceneId: "1", position: 1, clipUrl: url, inS: 0, outS: length, audioUrl: null, audioSeconds: null, lines: [] }],
        musicUrl: null, width: W, height: H, fps: 30, captions: false, endcard: { on: false, cta: "", website: "", seconds: 0, logoUrl: null },
      };
      logo = await pickFromFilm(whole, [v], [0], length, choice.corner);
    }
    const mark = await loadImage(LOGO_URL[logo]);
    if (!mark) throw new Error("The watermark logo could not be loaded. Reload the page and try again.");
    await seekTo(v, 0);

    v.muted = false;
    const dest = actx.createMediaStreamDestination();
    actx.createMediaElementSource(v).connect(dest);
    const stream = canvas.captureStream(30);
    dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    cleanup.push(() => { v.pause(); try { if (recorder.state !== "inactive") recorder.stop(); } catch { /* already stopped */ } });

    const draw = () => {
      c.fillStyle = "#000"; c.fillRect(0, 0, W, H);
      drawCover(c, v, W, H);
      const box = logoBox(choice.corner, W, H);
      c.save(); c.globalAlpha = OPACITY; c.drawImage(mark, box.x, box.y, box.w, box.h); c.restore();
    };

    await actx.resume();
    draw();
    recorder.start(500);
    try { await v.play(); } catch { throw new Error("The browser did not start the video. Press the button again."); }
    opts.onStage?.("Adding your logo. Keep this tab open and on screen.");

    const blob = await new Promise<Blob>((resolve, reject) => {
      let seen = -1, movedAt = performance.now(), done = false;
      const fail = (why: string) => { if (!done) { done = true; stopWatching(); reject(new Error(why)); } };
      const hidden = () => { if (document.hidden) fail(left); };
      document.addEventListener("visibilitychange", hidden);
      const watch = window.setInterval(() => {
        if (v.currentTime !== seen) { seen = v.currentTime; movedAt = performance.now(); }
        else if (!v.ended && performance.now() - movedAt > 15000) fail("The video stopped playing partway, so the logo was not added. Try again.");
      }, 1000);
      const stopWatching = () => { window.clearInterval(watch); document.removeEventListener("visibilitychange", hidden); };
      const frame = () => {
        if (done) return;
        if (opts.signal?.aborted) { fail("Stopped."); return; }
        draw();
        opts.onProgress?.(Math.min(v.currentTime, length), length);
        if (v.ended) {
          done = true; stopWatching();
          recorder.onstop = () => resolve(new Blob(chunks, { type: mime.split(";")[0] }));
          recorder.stop();
          return;
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    return { blob, mime: mime.split(";")[0], seconds: length, logo };
  } finally {
    cleanup.reverse().forEach(f => f());
  }
}

export function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const list = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return list.find(m => MediaRecorder.isTypeSupported(m)) || null;
}

// WebM files from MediaRecorder often report no length until they are scanned to the end, so ask for a far position first.
export function measureDuration(blob: Blob): Promise<number> {
  return new Promise(resolve => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(blob);
    const finish = (d: number) => { URL.revokeObjectURL(url); resolve(Number.isFinite(d) ? d : 0); };
    v.preload = "metadata";
    v.onerror = () => finish(0);
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) { finish(v.duration); return; }
      v.ontimeupdate = () => { if (Number.isFinite(v.duration)) { v.ontimeupdate = null; finish(v.duration); } };
      v.currentTime = 1e7;
    };
    v.src = url;
  });
}

export interface RunOptions { record: boolean; onProgress?: (t: number, total: number) => void; signal?: AbortSignal; onStage?: (text: string) => void }
export interface RunResult { blob: Blob | null; mime: string | null; seconds: number; noClipSound: number[]; logo: "white" | "gold" | null }

export async function runFilm(plan: Plan, canvas: HTMLCanvasElement, opts: RunOptions): Promise<RunResult> {
  const { segs, width: W, height: H, fps } = plan;
  if (!segs.length) throw new Error("There are no clips to put together.");
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("This browser could not start the picture canvas.");
  const starts = segStarts(segs), total = totalOf(segs);
  const cues = plan.captions ? buildCues(segs) : [];

  const mime = opts.record ? pickRecorderMime() : null;
  if (opts.record && !mime) throw new Error("This browser cannot record video. Use Chrome, Edge or Safari.");

  opts.onStage?.("Loading the clips and recordings…");
  const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
  const actx = new AC();
  const cleanup: (() => void)[] = [() => { actx.close().catch(() => {}); }];
  try {
    const [videos, clipSounds, buffers, music, logo] = await Promise.all([
      Promise.all(segs.map(s => loadVideo(s.clipUrl))),
      Promise.all(segs.map(s => (s.clipSound ? decodeClipSound(actx, s.clipUrl) : Promise.resolve(null)))),
      Promise.all(segs.map(s => (s.audioUrl ? decode(actx, s.audioUrl) : Promise.resolve(null)))),
      plan.musicUrl ? decode(actx, plan.musicUrl) : Promise.resolve(null),
      plan.endcard.on && plan.endcard.logoUrl ? loadImage(plan.endcard.logoUrl) : Promise.resolve(null),
    ]);
    await Promise.all(videos.map((v, i) => seekTo(v, segs[i].inS)));
    // A canvas that has drawn a clip from another web address is blocked from being recorded unless the address allows it.
    try { c.drawImage(videos[0], 0, 0, 2, 2); c.getImageData(0, 0, 1, 1); } catch { throw new Error("The browser blocked reading the clips for recording. Reload the page and try again."); }

    // The watermark is settled before anything plays.
    const mark = plan.watermark && plan.watermark.logo !== "none" ? plan.watermark : null;
    let chosen: "white" | "gold" | null = null;
    let markImage: HTMLImageElement | null = null;
    if (mark) {
      if (mark.logo === "auto") {
        opts.onStage?.("Choosing the watermark…");
        chosen = await pickFromFilm(plan, videos, starts, total, mark.corner);
        await Promise.all(videos.map((v, i) => seekTo(v, segs[i].inS)));
      } else chosen = mark.logo as "white" | "gold";
      markImage = await loadImage(LOGO_URL[chosen]);
      if (!markImage) throw new Error("The watermark logo could not be loaded. Reload the page and try again.");
    }

    const dest = opts.record ? actx.createMediaStreamDestination() : null;
    const sink: AudioNode = dest ?? actx.destination;
    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    if (opts.record && dest && mime) {
      const stream = canvas.captureStream(fps);
      dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
      recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 });
      recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    }

    await actx.resume();
    opts.onStage?.(opts.record ? "Putting the film together. Keep this tab open." : "Playing…");
    const startAt = actx.currentTime + 0.6;
    const sources: AudioScheduledSourceNode[] = [];
    // Scenes whose Sound switch is on but whose clip file gave no sound.
    const noClipSound = segs.filter((s, i) => s.clipSound && !clipSounds[i]).map(s => s.position);
    segs.forEach((s, i) => {
      const own = clipSounds[i];
      if (!own || s.inS >= own.duration) return;
      const g = actx.createGain(); g.gain.value = buffers[i] ? CLIP_VOLUME_UNDER_RECORDING : 1; g.connect(sink);
      const src = actx.createBufferSource(); src.buffer = own; src.connect(g);
      src.start(startAt + starts[i], s.inS, segDur(s));
      sources.push(src);
    });
    segs.forEach((s, i) => {
      const buf = buffers[i];
      if (!buf) return;
      const src = actx.createBufferSource(); src.buffer = buf; src.connect(sink);
      src.start(startAt + starts[i]); src.stop(startAt + starts[i] + segDur(s));
      sources.push(src);
    });
    if (music) {
      const g = actx.createGain(); g.gain.value = MUSIC_VOLUME; g.connect(sink);
      const src = actx.createBufferSource(); src.buffer = music; src.connect(g);
      src.start(startAt); src.stop(startAt + total);
      sources.push(src);
    }
    cleanup.push(() => { try { if (recorder && recorder.state !== "inactive") recorder.stop(); } catch { /* already stopped */ } });
    cleanup.push(() => { sources.forEach(s => { try { s.stop(); } catch { /* already stopped */ } }); videos.forEach(v => v.pause()); });

    // The recorder starts at film time 0, so the finished film has no lead-in before the first scene.
    let recording = false;
    let current = -1;
    const result = await new Promise<RunResult>((resolve, reject) => {
      const frame = () => {
        if (opts.signal?.aborted) { reject(new Error("Stopped.")); return; }
        const t = actx.currentTime - startAt;
        if (!recording && t >= 0) { recording = true; recorder?.start(500); }
        const tt = Math.max(0, Math.min(t, total - 0.001));
        let idx = 0;
        for (let i = 0; i < segs.length; i++) if (tt >= starts[i]) idx = i;
        if (idx !== current) {
          if (current >= 0) videos[current].pause();
          current = idx;
          const v = videos[idx];
          v.currentTime = segs[idx].inS;
          v.play().catch(() => {});
        }
        c.fillStyle = "#000"; c.fillRect(0, 0, W, H);
        const v = videos[idx];
        if (v.readyState >= 2) drawCover(c, v, W, H);
        const cue = cues.find(q => tt >= q.start && tt < q.end);
        if (cue) drawCaption(c, cue.text, W, H);
        if (plan.endcard.on && (plan.endcard.cta || plan.endcard.website || logo)) {
          const into = tt - (total - plan.endcard.seconds);
          if (into > 0) drawEndCard(c, plan.endcard, logo, Math.min(1, into / 0.4), W, H);
        }
        if (mark && markImage) {
          const box = logoBox(mark.corner, W, H);
          c.save(); c.globalAlpha = OPACITY; c.drawImage(markImage, box.x, box.y, box.w, box.h); c.restore();
        }
        opts.onProgress?.(Math.max(0, tt), total);
        if (t >= total) {
          if (!recorder) { resolve({ blob: null, mime: null, seconds: total, noClipSound, logo: chosen }); return; }
          recorder.onstop = () => resolve({ blob: new Blob(chunks, { type: mime!.split(";")[0] }), mime: mime!.split(";")[0], seconds: total, noClipSound, logo: chosen });
          recorder.stop();
          return;
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    return result;
  } finally {
    cleanup.reverse().forEach(f => f());
  }
}
