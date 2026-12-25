import type { Espeak } from '@spelling-creator/spellophone/core'
import { languageTag, type Voice } from './voices'
import config from './vocab.json'

export type Lexicon = Record<string, string | Record<string, string>>
export interface PhoneticBlock {
  ids: number[]
  /** Owner of each symbol. Negative values mark padding and word gaps. */
  owners: number[]
}

const vocab: Record<string, number> = config.vocab
const punctuation = /^[.,;:!?…—]$/u
const startsVowel = /^(?:[aeiou]|hon(?:est|ou?r)|hour)/i
const startsConsonant = /^(?:uni(?:form|on|ver)|euro|one|user|use|usual)/i

/** Resolve common weak forms while retaining stresses on content words. */
function englishWord(body: string, prev: string, next: string, dict: Lexicon, us: boolean): string | undefined {
  const lower = body.toLowerCase()
  const vowel = startsVowel.test(next) && !startsConsonant.test(next)
  if (next) {
    if (lower === 'the') return vowel ? 'ði' : 'ðə'
    if (lower === 'a') return 'ə'
    if (lower === 'an') return 'ən'
    if (lower === 'to') return vowel ? 'tu' : 'tə'
    if (lower === 'of') return 'əv'
    if (lower === 'and') return 'ənd'
    if (lower === 'for') return us || vowel ? 'fəɹ' : 'fə'
    if (lower === 'was') return 'wəz'
    if (lower === 'can' && !/^(?:a|the|his|her)$/i.test(prev)) return 'kən'
  }
  if (lower === 'read' && /^(?:had|have|has|already|just)$/i.test(prev)) return 'ɹˈɛd'
  if (lower === 'wind' && /^(?:to|will|him|her|must|can)$/i.test(prev)) return 'wˈInd'
  if (lower === 'used' && next.toLowerCase() === 'to') return 'jˈust'
  if (lower === 'live' && /^(?:show|music|broadcast|audio)$/i.test(next)) return 'lˈIv'
  if (lower === 'i') return 'I'
  if (/^[A-Z]{2,5}$/.test(body) && !Object.hasOwn(dict, body)) return undefined
  const key = Object.hasOwn(dict, lower) ? lower : body
  if (!Object.hasOwn(dict, key)) return undefined
  const entry = dict[key]
  if (typeof entry === 'string') return entry
  if (/^(?:to|will|could|can|must|should|may)$/i.test(prev) && entry.VERB) return entry.VERB
  return entry.DEFAULT
}

/** Reconcile eSpeak's IPA with the symbol set of Kokoro's English training front end. */
function englishFallback(ipa: string, us: boolean) {
  const phones = ipa.replace(/eɪ/g, 'A').replace(/aɪ/g, 'I').replace(/oʊ/g, 'O')
    .replace(/əʊ/g, 'Q').replace(/aʊ/g, 'W').replace(/ɔɪ/g, 'Y').replace(/dʒ/g, 'ʤ')
    .replace(/tʃ/g, 'ʧ').replace(/ɚ/g, 'əɹ').replace(/r/g, 'ɹ').replace(/ʲ/g, 'j')
    .replace(/x/g, 'k').replace(/ɬ/g, 'l').replace(/ᵻ/g, 'ɪ')
  return us ? phones.replace(/ɜː/g, 'ɜɹ').replaceAll('ː', '') : phones
}

function cleanWord(word: string) {
  return word.replace(/’/gu, "'").replace(/[“”"«»¿¡()\[\]{}]/gu, '')
    .replace(/[。।]/gu, '.').replace(/，/gu, ',').replace(/！/gu, '!').replace(/？/gu, '?')
    .replace(/[–―]/gu, '—').replace(/\.{2,}/gu, '…').trim()
}

/**
 * All phonemes emitted for an expansion (e.g. 'forty two') have one owner.
 * Punctuation and gap symbols consume real decoder frames too.
 */
export function phoneticBlocks(words: readonly string[], voice: Voice, engine: Pick<Espeak, 'phonemes'>, dict?: Lexicon) {
  const lang = languageTag(voice.language)
  const us = lang === 'en-us'
  const normalized = words.map(cleanWord)
  const units: { owner: number; phones: number[]; hardStop: boolean }[] = []
  const fallback = (value: string) => {
    const raw = engine.phonemes(value, { voice: lang }).replace(/\([a-z-]+\)/gi, '').replace(/\s+/gu, ' ')
    return dict ? englishFallback(raw, us) : raw
  }
  for (let owner = 0; owner < normalized.length; owner++) {
    const value = normalized[owner]
    const previous = normalized[owner - 1] || ''
    const following = normalized[owner + 1] || ''
    // Let the locale's front end read decimal amounts and clock times whole.
    const parts = value.split(/((?<!\d)[.,:]|[.,:](?!\d)|[;!?…—]|\s+|(?<=\p{L})-(?=\p{L}))/gu).filter(Boolean)
    let phonemes = ''
    for (let i = 0; i < parts.length; i++) {
      const word = parts[i]
      if (!word.trim() || word === '-') { phonemes += ' '; continue }
      if (punctuation.test(word)) { phonemes += word; continue }
      const prev = i === 0 ? previous : parts[i - 2] ?? ''
      const next = i === parts.length - 1 ? following : parts[i + 1].trim() ? '' : parts[i + 2] ?? ''
      const known = dict && englishWord(word, prev, next, dict, us)
      // Bound requests to the C front end for OCR runs and pasted identifiers.
      if (known) phonemes += known
      else for (const slice of word.match(/.{1,128}/gu) ?? []) phonemes += fallback(slice)
    }
    const phones = Array.from(phonemes.trim(), symbol => vocab[symbol]).filter(Number.isInteger)
    if (!phones.length) continue
    for (let i = 0; i < phones.length; i += 300) {
      units.push({ owner, phones: phones.slice(i, i + 300), hardStop: /[.?!…]$/u.test(value) })
    }
  }
  const blocks: PhoneticBlock[] = []
  let ids = [0], owners = [-1]
  function finish() {
    if (ids.length > 1) {
      ids.push(0)
      owners.push(-1)
      blocks.push({ ids, owners })
    }
    ids = [0]
    owners = [-1]
  }
  for (const { owner, phones, hardStop } of units) {
    if (ids.length + phones.length + 2 > 330) finish()
    if (ids.length > 1) { ids.push(vocab[' ']); owners.push(-1) }
    ids.push(...phones)
    for (let j = 0; j < phones.length; j++) owners.push(owner)
    if (ids.length > 145 && hardStop) finish()
  }
  finish()
  return blocks
}
