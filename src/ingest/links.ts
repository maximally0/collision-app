export function publicURL(value: string, relativeTo?: string) {
  let url: URL
  try { url = new URL(value.trim(), relativeTo) } catch { throw new Error('Enter a full public HTTPS link.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Use a public HTTPS link without embedded credentials or a custom port.')
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host.includes('.') || host.startsWith('[') || /(?:^|\.)(?:local|localhost|internal|lan|home|test|invalid)$/.test(host)
      || /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host)) {
    throw new Error('Choose a publicly accessible article link, or import a saved file.')
  }
  url.hash = ''
  return url
}

export function safeLink(value: string | null | undefined, base?: string) {
  if (!value) return
  try { return publicURL(value, base).href } catch { return }
}

export function isYouTubeURL(raw: string) {
  try {
    const host = new URL(raw).hostname
    return /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(host)
  } catch { return false }
}
