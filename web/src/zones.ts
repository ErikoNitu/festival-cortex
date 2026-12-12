// The festival map's zones (from the twin, through the ticket app): names for the picker and the
// filter chip. Loaded once per page; an empty list while the twin's map is still loading.
import { useEffect, useState } from 'react'
import { api, type Zone } from './api'

// "Alege pe hartă": a form asks the live map (MiniMap) for the next zone clicked on it.
export const PICK_ZONE = 'tichete:pick-zone'
export function pickZoneOnMap(done: (zone: string) => void) {
  window.dispatchEvent(new CustomEvent(PICK_ZONE, { detail: done }))
}

let cache: Zone[] | null = null
let pending: Promise<Zone[]> | null = null

function load(): Promise<Zone[]> {
  if (cache?.length) return Promise.resolve(cache)
  pending ??= api
    .zones()
    .then((z) => ((cache = z), z))
    .catch(() => [])
    .finally(() => (pending = null))
  return pending
}

export function useZones(): Zone[] {
  const [zones, setZones] = useState<Zone[]>(cache ?? [])
  useEffect(() => {
    let live = true
    void load().then((z) => live && setZones(z))
    // The ticket app loads the map from the twin in the background: ask again if it was empty.
    const t = window.setTimeout(() => !cache?.length && void load().then((z) => live && setZones(z)), 3000)
    return () => ((live = false), clearTimeout(t))
  }, [])
  return zones
}

export function zoneName(zones: Zone[], id?: string | null): string {
  if (!id) return ''
  return zones.find((z) => z.id === id)?.name ?? id.replace(/^zone:/, '').replace(/-/g, ' ')
}
