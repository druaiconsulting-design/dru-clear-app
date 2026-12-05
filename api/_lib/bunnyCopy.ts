// DRU AI Leadership Ecosystem — api/_lib/bunnyCopy.ts
// The Video Hub's copy-to-Bunny steps, shared by "Send to…" in the Video Hub (api/hub-send-to-bunny.ts)
// and Approve + Upload on Travis's Video Ready card (api/hub-travis-video.ts).
// Files that start with an underscore are not served as routes.

export type Destination = 'social' | 'course' | 'members'

// Each Bunny library has its own library ID and its own upload key, both kept in the
// team's shared Vercel variables. The library ID names are the ones DeAnna set up.
// The upload key is also a shared VITE_BUNNY_ variable (plain BUNNY_ names are not used, because
// a project's own variable of the same name would override the shared one). The exact names below
// are tried first, then any VITE_BUNNY_ ...API_KEY variable whose name carries the library's name.
// Only variable NAMES are ever reported, never values.
export const DESTINATIONS: Record<Destination, { label: string; libraryEnvs: string[]; keyEnvs: string[]; keyPattern: RegExp }> = {
  social: {
    label: 'Social',
    libraryEnvs: ['VITE_BUNNY_SOCIAL_MEDIA_LIBRARY_ID'],
    keyEnvs: ['VITE_BUNNY_SOCIAL_MEDIA_API_KEY'],
    keyPattern: /SOCIAL/,
  },
  course: {
    label: 'Course',
    libraryEnvs: ['VITE_BUNNY_COURSES_LIBRARY_ID'],
    keyEnvs: ['VITE_BUNNY_COURSES_API_KEY'],
    keyPattern: /COURSE/,
  },
  members: {
    label: 'Members',
    libraryEnvs: ['VITE_BUNNY_DRU_APP_LIBRARY_ID'],
    keyEnvs: ['VITE_BUNNY_DRU_APP_API_KEY'],
    keyPattern: /(DRU_APP|(^|_)APP(_|$))/,
  },
}

export function resolveDestination(d: Destination) {
  const cfg = DESTINATIONS[d]
  const libraryName = cfg.libraryEnvs.find(n => !!process.env[n]) || null
  let keyName = cfg.keyEnvs.find(n => !!process.env[n]) || null
  if (!keyName) {
    keyName = Object.keys(process.env).find(
      n => /^VITE_BUNNY/.test(n) && /API_KEY$/.test(n) && !/TOKEN/.test(n) && cfg.keyPattern.test(n) && !!process.env[n]
    ) || null
  }
  return {
    libraryName,
    keyName,
    libraryId: libraryName ? process.env[libraryName]! : null,
    apiKey: keyName ? process.env[keyName]! : null,
  }
}

export interface BunnyCopy {
  destination: Destination
  library_id: string
  bunny_video_id: string
  sent_at: string
}

export type CopyResult = { ok: true; copy: BunnyCopy } | { ok: false; status: number; error: string }

const bad = (status: number, error: string): CopyResult => ({ ok: false, status, error })

// Copies a Video Que original into one Bunny library and records the copy on the shelf item.
// The original stays in the Hub.
export async function copyItemToBunny(
  supa: { url: string; serviceKey: string },
  item: any,
  destination: Destination
): Promise<CopyResult> {
  const dest = DESTINATIONS[destination]

  // Make sure this library's ID and upload key reach the app.
  const resolved = resolveDestination(destination)
  const libraryId = resolved.libraryId
  const apiKey = resolved.apiKey
  const missing = [
    !libraryId && `the library ID (${dest.libraryEnvs.join(' or ')})`,
    !apiKey && `the upload key (looked for ${dest.keyEnvs.join(', ')}, or any VITE_BUNNY_ API key variable named for ${dest.label})`,
  ].filter(Boolean)
  if (missing.length) {
    const seen = Object.keys(process.env).filter(n => /BUNNY/.test(n)).sort()
    return bad(
      500,
      `The ${dest.label} library is not connected yet. This app cannot see ${missing.join(' and ')}. ` +
      `Bunny variables it can see: ${seen.length ? seen.join(', ') : 'none'}.`
    )
  }

  const copies: BunnyCopy[] = Array.isArray(item.bunny_copies) ? item.bunny_copies : []
  const supaUrl = supa.url
  const sbHeaders = { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}`, 'Content-Type': 'application/json' }

  let guid: string | undefined
  try {
    // 5. A short-lived private link to the original, for this transfer only.
    const signRes = await fetch(
      `${supaUrl}/storage/v1/object/sign/hub-videos/${item.storage_path.split('/').map(encodeURIComponent).join('/')}`,
      { method: 'POST', headers: sbHeaders, body: JSON.stringify({ expiresIn: 3600 }) }
    )
    if (!signRes.ok) return bad(500, `Could not open the original in the Hub (${signRes.status}).`)
    const signed: any = await signRes.json()
    const sourceUrl = `${supaUrl}/storage/v1${signed.signedURL}`

    // 6. Create the video in Bunny, then stream the original into it.
    const createRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos`, {
      method: 'POST',
      headers: { AccessKey: apiKey!, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ title: item.title }),
    })
    if (!createRes.ok) return bad(502, `Bunny refused to create the video (${createRes.status}): ${(await createRes.text()).slice(0, 200)}`)
    guid = (await createRes.json())?.guid
    if (!guid) return bad(502, 'Bunny did not return a video ID.')

    const source = await fetch(sourceUrl)
    if (!source.ok || !source.body) throw new Error(`Could not read the original (${source.status}).`)

    const uploadRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${guid}`, {
      method: 'PUT',
      headers: { AccessKey: apiKey! },
      body: source.body as any,
      // Required in Node 18+ when streaming a request body
      // @ts-ignore
      duplex: 'half',
    })
    if (!uploadRes.ok) throw new Error(`Bunny upload ${uploadRes.status}: ${(await uploadRes.text()).slice(0, 200)}`)

    // 7. Record the copy on the shelf item.
    const copy: BunnyCopy = { destination, library_id: String(libraryId), bunny_video_id: guid, sent_at: new Date().toISOString() }
    const saveRes = await fetch(`${supaUrl}/rest/v1/video_hub_items?id=eq.${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      headers: { ...sbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({ bunny_copies: [...copies, copy], updated_at: new Date().toISOString() }),
    })
    if (!saveRes.ok) {
      // The copy exists in Bunny; report its ID so nothing is lost.
      return bad(500, `The copy is in Bunny (video ID ${guid}) but Video Que could not be updated (${saveRes.status}).`)
    }
    return { ok: true, copy }
  } catch (err: any) {
    // Remove the empty Bunny video if the transfer failed part-way.
    if (guid) {
      try {
        await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${guid}`, { method: 'DELETE', headers: { AccessKey: apiKey! } })
      } catch { /* best effort */ }
    }
    console.error('[bunny-copy] failed:', err)
    return bad(500, err?.message || 'The transfer to Bunny failed.')
  }
}
