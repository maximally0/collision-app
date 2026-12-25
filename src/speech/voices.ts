/** Voice ids remain stable in saved presets and model/audio cache entries. */
export interface Voice {
  id: string
  name: string
  language: string
  accent: string
  description: string
  provider: 'Kokoro' | 'eSpeak NG' | 'ElevenLabs'
  downloadMB?: number
  cloud?: boolean
}

const neural = (id: string, name: string, language: string, accent: string, description: string): Voice => ({
  id, name, language, accent, description, provider: 'Kokoro',
  downloadMB: id === 'af_msa' ? 35 : language.startsWith('en') ? 90 : 87,
})

const instant = (id: string, language: string, accent: string): Voice => ({
  id: 'instant-' + id, name: 'Instant · ' + accent, language, accent,
  description: 'Small, synthetic voice for immediate offline playback.',
  provider: 'eSpeak NG',
})

export const voices: Voice[] = [
  neural('af_msa', 'Mia', 'en-US', 'American', 'Compact voice for faster generation'),
  neural('af_heart', 'Heart', 'en-US', 'American', 'Warm, clear and measured'),
  neural('af_bella', 'Bella', 'en-US', 'American', 'Bright, conversational and natural'),
  neural('af_nicole', 'Nicole', 'en-US', 'American', 'Soft and close to the microphone'),
  neural('am_michael', 'Michael', 'en-US', 'American', 'Full, steady and direct'),
  neural('am_puck', 'Puck', 'en-US', 'American', 'Lively and expressive'),
  neural('bf_emma', 'Emma', 'en-GB', 'British', 'Light and expressive'),
  neural('bm_george', 'George', 'en-GB', 'British', 'Resonant and composed'),
  neural('ef_dora', 'Dora', 'es-ES', 'Spanish', 'Clara y tranquila'),
  neural('em_alex', 'Alex', 'es-ES', 'Spanish', 'Cálida y conversacional'),
  neural('ff_siwis', 'Siwis', 'fr-FR', 'French', 'Claire et posée'),
  neural('hf_alpha', 'Alpha', 'hi-IN', 'Hindi', 'शांत और स्पष्ट'),
  neural('hf_beta', 'Beta', 'hi-IN', 'Hindi', 'सहज और स्वाभाविक'),
  neural('hm_omega', 'Omega', 'hi-IN', 'Hindi', 'गंभीर और स्पष्ट'),
  neural('hm_psi', 'Psi', 'hi-IN', 'Hindi', 'सरल और सहज'),
  neural('if_sara', 'Sara', 'it-IT', 'Italian', 'Chiara ed espressiva'),
  neural('im_nicola', 'Nicola', 'it-IT', 'Italian', 'Calma e profonda'),
  neural('pf_dora', 'Dora', 'pt-BR', 'Brazilian', 'Serena e natural'),
  neural('pm_alex', 'Alex', 'pt-BR', 'Brazilian', 'Clara e descontraída'),
  instant('en', 'en-US', 'English'),
  instant('es', 'es-ES', 'Spanish'),
  instant('fr', 'fr-FR', 'French'),
  instant('hi', 'hi-IN', 'Hindi'),
  instant('it', 'it-IT', 'Italian'),
  instant('pt', 'pt-BR', 'Portuguese'),
  instant('de', 'de-DE', 'German'),
  instant('nl', 'nl-NL', 'Dutch'),
  instant('pl', 'pl-PL', 'Polish'),
  instant('ar', 'ar', 'Arabic'),
  instant('tr', 'tr-TR', 'Turkish'),
  {
    id: 'elevenlabs', name: 'ElevenLabs', language: 'mul', accent: 'Multilingual',
    description: 'Your API key. Sends text to ElevenLabs. Charges may apply.',
    provider: 'ElevenLabs', cloud: true,
  },
]

export const defaultVoice = voices[0].id

/** Suggest an installed-catalogue voice without overwriting a compatible preference. */
export function voiceForLanguage(language: string, currentId = defaultVoice) {
  const current = voices.find(v => v.id === currentId) ?? voices[0]
  const tag = language.trim().toLowerCase().replaceAll('_', '-')
  const locale = tag.split('-')[0]
  const compatible = (voice: Voice) => voice.language.split('-')[0] === locale
  if (current.cloud || compatible(current)) return current.id
  if (current.provider === 'eSpeak NG') {
    const instant = voices.find(v => v.provider === current.provider && compatible(v))
    if (instant) return instant.id
  }
  return voices.find(v => v.language.toLowerCase() === tag)?.id ?? voices.find(compatible)?.id ?? current.id
}

export function findVoice(id: string) {
  const voice = voices.find(candidate => candidate.id === id)
  if (!voice) throw new Error('Choose a voice available on this device.')
  return voice
}

export function voiceModel(voice: Voice) {
  return voice.id === 'af_msa' ? 'small' : 'full'
}

export function languageTag(language: string) {
  return /^(en|pt|fr)-/.test(language) ? language.toLowerCase() : language.split('-')[0]
}

export function dictionaryId(voice: Voice) {
  return voice.language === 'en-US' ? 'us_gold' : voice.language === 'en-GB' ? 'gb_gold' : undefined
}

/** Short original lines for previews. No private text is needed. */
export const previewTexts: Record<string, string> = {
  en: 'A single page can open a door to a whole new world.',
  es: 'Una sola página puede abrir la puerta a un mundo nuevo.',
  fr: 'Une seule page peut ouvrir la porte à un monde nouveau.',
  hi: 'एक पन्ना भी एक नई दुनिया का दरवाज़ा खोल सकता है।',
  it: 'Una sola pagina può aprire la porta a un mondo nuovo.',
  pt: 'Uma única página pode abrir a porta para um mundo novo.',
  de: 'Eine einzige Seite kann die Tür zu einer neuen Welt öffnen.',
  nl: 'Eén pagina kan de deur naar een nieuwe wereld openen.',
  pl: 'Jedna strona może otworzyć drzwi do nowego świata.',
  ar: 'صفحة واحدة قد تفتح لك باباً إلى عالم جديد.',
  tr: 'Tek bir sayfa yeni bir dünyanın kapısını açabilir.',
}
