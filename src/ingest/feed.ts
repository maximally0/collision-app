import { finish } from './common'
import { safeLink } from './links'
import { element, elements, field, markupBlocks, parseXML } from './markup'
import type { FeedItem, ImportedDocument } from './types'

export function importFeed(text: string, name: string, source: Blob, base?: string): ImportedDocument {
  const xml = parseXML(text, 'the feed')
  const channel = element(xml, 'channel') || xml.documentElement
  const title = field(channel, 'title') || name
  const items = [...elements(xml, 'item'), ...elements(xml, 'entry')]
  if (!items.length) throw new Error('No RSS or Atom entries were found. Import an article URL or a feed with items.')
  const feed: FeedItem[] = []
  const seen = new Set<string>()
  const chapters = []
  for (const item of items.slice(0, 500)) {
    const links = elements(item, 'link')
    const primary = links.find(link => !link.hasAttribute('rel') || link.getAttribute('rel') === 'alternate')
    const url = safeLink(primary?.getAttribute('href') || primary?.textContent, base)
    const id = field(item, 'guid') || field(item, 'id') || url || String(feed.length + 1)
    if (seen.has(id)) continue
    seen.add(id)
    const resource = element(item, 'enclosure') || links.find(link => link.getAttribute('rel') === 'enclosure')
    const mediaURL = safeLink(resource?.getAttribute('url') || resource?.getAttribute('href'), base)
    // Publishers often put the plain transcript first. Prefer a timed
    // format so the selected episode can play its original recording.
    const choices = elements(item, 'transcript').map(el => ({
      type: el.getAttribute('type') || 'text/plain', url: safeLink(el.getAttribute('url'), base),
    })).filter(choice => choice.url)
    const transcriptURL = [/vtt/i, /json/i, /subrip|srt/i, /text\/plain/i, /html/i]
      .map(format => choices.find(choice => format.test(choice.type))?.url).find(Boolean)
    const content = field(item, 'encoded') || field(item, 'content') || field(item, 'description') || field(item, 'summary')
    const paragraphs = content ? markupBlocks(content).blocks.map(b => b.text) : []
    const itemTitle = field(item, 'title') || 'Entry ' + (feed.length + 1)
    const description = paragraphs.join('\n\n')
    feed.push({
      id, title: itemTitle, description, url, mediaURL, transcriptURL,
      date: field(item, 'pubDate') || field(item, 'published') || field(item, 'updated') || undefined,
      author: field(item, 'creator') || field(item, 'author') || undefined,
    })
    chapters.push({ title: itemTitle, paragraphs: paragraphs.length ? paragraphs : [itemTitle] })
  }
  const warnings = items.length > 500 ? ['Imported the first 500 entries from this feed.'] : []
  if (feed.some(item => item.mediaURL)) warnings.push('Episode descriptions imported. Choose an episode to load the transcript or recording.')
  return finish({ title, chapters, feed, source, sourceURL: base, format: 'RSS', warnings,
    language: field(channel, 'language') || xml.documentElement.getAttribute('xml:lang') || undefined,
    author: Array.from(channel.children).find(el => el.localName === 'author')?.textContent || undefined,
  })
}
