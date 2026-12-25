import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Narration } from './types'

interface SavedSpeech extends DBSchema {
  clips: {
    key: string
    value: Narration
  }
  usage: {
    key: string
    value: { key: string; voice: string; scope?: string; size: number; used: number }
    indexes: { used: number }
  }
}

const LIMIT = 160 * 1024 * 1024
let pending: Promise<IDBPDatabase<SavedSpeech>> | undefined

/**
 * Store PCM with its marks atomically. Keep bookkeeping separate so eviction
 * never reads hundreds of megabytes of audio into memory.
 */
function db() {
  return pending ??= openDB<SavedSpeech>('collision-narration', 1, {
    upgrade(database) {
      database.createObjectStore('clips')
      database.createObjectStore('usage', { keyPath: 'key' }).createIndex('used', 'used')
    },
    terminated() { pending = undefined },
  })
}

export async function readClip(key: string): Promise<Narration | undefined> {
  const store = await db()
  const tx = store.transaction(['clips', 'usage'], 'readwrite')
  const clip = await tx.objectStore('clips').get(key)
  if (clip) {
    const log = tx.objectStore('usage')
    const record = await log.get(key)
    if (record) await log.put({ ...record, used: Date.now() })
  }
  await tx.done
  if (clip) return { ...clip, cache: 'saved', backend: undefined }
}

export async function saveClip(key: string, voice: string, clip: Narration, scope?: string) {
  if (clip.blob.size > LIMIT || clip.cache !== 'generated') return
  const store = await db()
  const tx = store.transaction(['clips', 'usage'], 'readwrite')
  const clips = tx.objectStore('clips')
  const log = tx.objectStore('usage')
  try {
    const all = await log.index('used').getAll()
    let total = clip.blob.size + all.reduce((bytes, item) => bytes + (item.key === key ? 0 : item.size), 0)
    for (const item of all) {
      if (total <= LIMIT) break
      if (item.key === key) continue
      await clips.delete(item.key)
      await log.delete(item.key)
      total -= item.size
    }
    await clips.put(clip, key)
    await log.put({ key, voice, scope, size: clip.blob.size, used: Date.now() })
    await tx.done
  } catch (error) {
    // A quota abort can reject the operation and the transaction separately.
    await tx.done.catch(() => {})
    throw error
  }
}

export async function clearClips(filter?: { voice?: string; scope?: string }) {
  if (!globalThis.indexedDB) return
  const store = await db()
  const tx = store.transaction(['clips', 'usage'], 'readwrite')
  const clips = tx.objectStore('clips')
  const log = tx.objectStore('usage')
  if (!filter) {
    await clips.clear()
    await log.clear()
  } else {
    for (const entry of await log.getAll()) {
      if (filter.voice && entry.voice !== filter.voice) continue
      if (filter.scope && entry.scope !== filter.scope) continue
      await clips.delete(entry.key)
      await log.delete(entry.key)
    }
  }
  await tx.done
}

export async function speechCacheUsage() {
  const entries = await (await db()).getAll('usage')
  return { clips: entries.length, bytes: entries.reduce((n, entry) => n + entry.size, 0) }
}
