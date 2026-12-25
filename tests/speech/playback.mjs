/**
 * Run at the project root after "npm run assets".
 * node tests/speech/playback.mjs
 *
 * This production fixture imports the actual player, sound graph and voices.
 * All audio comes from the bundled story or live local synthesis. For two
 * control-flow cases we supply a local provider to hold a prefetch open or
 * log a change of cloud voice ID without sending a paid request.
 */
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { measurements, openFixture } from './fixture.mjs'

const { browser, root, server } = await openFixture('playback')
const watchdog = setTimeout(() => void browser.close(), 180_000)
try {
  const page = await browser.newPage()
  const errors = []
  const external = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(root + '/')) external.push(new URL(request.url()).origin)
  })
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname)
  })
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
    if (message.type() === 'log') console.log(message.text())
  })
  await page.goto(root + '/tests/speech/playback.html')
  await page.waitForFunction(() => window.playback)
  await page.getByRole('button').click()
  const report = await page.evaluate(async () => {
    const { speech, sample, prepare, defaults, Player, Soundstage } = window.playback
    const results = {}
    const failures = []
    const record = (name, value) => {
      results[name] = value
      console.log('Recorded ' + name)
    }
    const expect = (ok, message) => { if (!ok) failures.push(message) }
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const until = async (check, label) => {
      const limit = performance.now() + 15_000
      while (!check()) {
        if (performance.now() > limit) throw Error('Timed out waiting for ' + label)
        await pause(5)
      }
    }
    const playing = async player => {
      await until(() => player.snapshot.phase === 'playing' || player.snapshot.error, 'playback')
      if (player.snapshot.error) throw Error(player.snapshot.error)
    }
    const phrase = 'The station road was blocked.'
    const words = phrase.split(' ').map(text => ({ text, spoken: text }))
    const clip = await speech.synthesize(words, { voice: 'instant-en' })
    const book = count => ({
      title: 'Reading fixture', language: 'en', format: 'Text',
      chapters: Array.from({ length: count }, (_, i) => ({ title: 'Chapter ' + i, paragraphs: [phrase] })),
    })
    const opening = {
      ...sample, chapters: [{ title: 'Opening', paragraphs: [sample.chapters[0].paragraphs[0]] }],
    }
    const run = async (doc, settings, check, provider) => {
      const player = new Player(doc, { ...defaults, ...settings }, 0, provider)
      const dispose = player.mount()
      try { await check(player) } finally { dispose() }
    }

    // Immediate pauses exercise media clock truncation to whole microseconds.
    // Keep the cursor check independent of the binary search in the player.
    await run(opening, { voice: 'af_msa' }, async player => {
      const checks = []
      const log = (target, kind) => {
        player.pause()
        const mark = player.mediaMarks.marks[target]
        const actual = player.snapshot.index
        const elapsed = player.media.currentTime - mark.start
        expect(player.mediaMarks.source === 'bundled', 'Unexpected live generation during a bundled seek')
        expect(actual === target, kind + ' expected token ' + target + ', found ' + actual)
        expect(elapsed >= -0.000002 && elapsed < mark.end - mark.start, kind + ' media time outside word')
        checks.push({ kind, voice: player.settings.voice, target, actual, startErrorMs: +(elapsed * 1000).toFixed(6) })
      }
      for (const voice of ['af_msa', 'af_heart', 'bf_emma', 'am_michael']) {
        player.configure({ voice })
        for (const target of [4, 1, 18, 7, 3, 15, 5, 2, 30, 4]) {
          player.seek(target, true)
          await playing(player)
          log(target, 'seek')
        }
      }
      for (const voice of ['af_msa', 'af_heart', 'bf_emma', 'am_michael', 'af_msa']) {
        player.seek(4, true)
        await playing(player)
        player.configure({ voice })
        await playing(player)
        log(4, 'live-switch')
      }
      player.seek(4, true)
      await playing(player)
      await pause(60)
      player.configure({ rate: 1.75 })
      expect(player.media.playbackRate === 1.75 && player.media.preservesPitch, 'Live pitch-preserving rate change')
      player.pause()
      const before = player.media.currentTime
      await pause(120)
      const pausedDriftMs = Math.abs(player.media.currentTime - before) * 1000
      expect(pausedDriftMs < 1, 'Media clock advanced while paused')
      player.play()
      await playing(player)
      const resumeDeltaMs = (player.media.currentTime - before) * 1000
      expect(resumeDeltaMs >= -1 && resumeDeltaMs < 100, 'Resume returned to the wrong media position')
      player.pause()
      player.seek(7, false)
      player.configure({ channel: 'silent', view: 'focus', wpm: 550 })
      const silent = player.snapshot.index
      player.configure({ channel: 'voice', view: 'page', rate: 1 })
      expect(silent === 7 && player.snapshot.index === 7, 'Mode change moved the shared cursor')
      record('cursor', { checks, pausedDriftMs, resumeDeltaMs, silent })
    })

    // No credential is needed. A local provider reports which version of
    // the request it received and returns actual on-device speech.
    await run(book(1), { voice: 'elevenlabs' }, async player => {
      const log = []
      player.authorize({ cloudVoiceId: 'first-voice' })
      player.seek(2, true)
      await playing(player)
      player.pause()
      log.push(player.snapshot.index)
      player.authorize({ cloudVoiceId: 'second-voice' })
      player.configure({ voice: 'elevenlabs', channel: 'voice' })
      expect(!player.active && !player.mediaMarks, 'Voice change reused loaded cloud audio or auto-started playback')
      player.play()
      await playing(player)
      player.pause()
      log.push(player.snapshot.index)
      expect(log.every(index => index === 2), 'Changing provider voices moved the cursor')
      record('providerCursor', log)
    }, async (tokens, options) => {
      const ids = results.providerIds ??= []
      ids.push(options.cloudVoiceId)
      return clip
    })
    expect(results.providerIds?.join(',') === 'first-voice,second-voice', 'Stale provider configuration')

    // Hold generation of chapter two until a nonadjacent jump completes.
    let unblock
    const held = new Promise(resolve => { unblock = resolve })
    const pending = []
    await run(book(4), {}, async player => {
      player.play()
      await until(() => pending.length > 1, 'next chapter prefetch')
      player.seek(16, true)
      await playing(player)
      const requests = pending.map(({ chapter, signal }) => ({ chapter, aborted: signal.aborted }))
      expect(requests.some(item => item.chapter === 1 && item.aborted), 'Obsolete prefetch survived a distant seek')
      expect(requests.some(item => item.chapter === 3 && !item.aborted), 'Destination request was canceled')
      expect(player.snapshot.index === 16, 'Wrong cursor after jumping over a pending chapter')
      record('prefetch', { requests, index: player.snapshot.index })
      unblock()
    }, async (tokens, options) => {
      const chapter = tokens[0].chapter
      pending.push({ chapter, signal: options.signal })
      if (chapter === 1) await held
      options.signal.throwIfAborted()
      return clip
    })

    // Gate an actual chapter transition. Inspect the sound lifecycle via its
    // public update method and verify that session time excludes buffering.
    let continueReading
    const buffering = new Promise(resolve => { continueReading = resolve })
    const updates = []
    const update = Soundstage.prototype.update
    Soundstage.prototype.update = function (next, active, speaking) {
      updates.push({ active, speaking })
      return update.call(this, next, active, speaking)
    }
    try {
      await run(book(2), { beats: true, rate: 3 }, async player => {
        player.play()
        await playing(player)
        await until(() => player.snapshot.phase === 'loading', 'chapter transition')
        const start = player.elapsed
        await pause(330)
        const stalled = {
          elapsedMs: (player.elapsed - start) * 1000,
          mediaPaused: player.media.paused, audioEnabled: updates.at(-1)?.active,
        }
        expect(stalled.elapsedMs < 1 && stalled.mediaPaused && stalled.audioEnabled === false, 'Audio continued during a buffer wait')
        continueReading()
        await playing(player)
        const resumed = updates.at(-1)?.active
        expect(resumed && player.snapshot.index === words.length, 'Sound or cursor failed to resume at chapter two')
        record('buffering', { stalled, resumed })
      }, async tokens => {
        if (tokens[0].chapter === 1) await buffering
        return clip
      })
    } finally {
      continueReading()
      Soundstage.prototype.update = update
    }

    const recorded = {
      ...book(1), media: clip.blob,
      cues: [{
        start: 0, end: clip.duration, text: phrase, confidence: 1, timing: 'word',
        words: words.map((word, index) => ({ text: word.text, ...clip.marks[index] })),
      }],
    }
    await run(recorded, { channel: 'original', voice: 'instant-en' }, async player => {
      const indices = []
      for (const channel of ['original', 'voice', 'original']) {
        player.configure({ channel })
        player.seek(3, true)
        await playing(player)
        player.pause()
        indices.push(player.snapshot.index)
        expect((player.mediaMarks.source === 'original') === (channel === 'original'), 'Source/narration substitution')
      }
      expect(indices.every(i => i === 3), 'Source and narration switched to different words')
      record('recording', indices)
    })

    const cases = [
      ['es', 'Sofía pagó 3,25 euros.'],
      ['fr', 'François arrive à 10:30.'],
      ['ar', 'هذه محطة على اليسار.'],
      ['hi', 'राहुल सुबह आठ बजे पहुँचा।'],
      ['hi', 'यहाँ का मौसम सुहाना है।'],
      ['tr', 'İstanbul kıyısında bir çocuk oynuyor.'],
      ['en', 'A bright 🌊 day, indeed.'],
      ['en', 'Today at 9:15, Dr. Ana Reyes paid $12.50.'],
      ['en', 'The price rose by 52% last year.'],
      ['en', 'Read 20÷4=5, then 2³.'],
      ['en', 'Very ' + 'long'.repeat(100) + ' day.'],
    ]
    const rows = []
    for (const [language, line] of cases) {
      const doc = { language, chapters: [{ title: '', paragraphs: [line] }] }
      const tokens = prepare(doc).tokens
      const audio = await speech.synthesize(tokens, { voice: 'instant-' + language })
      const marks = audio.marks
      expect(marks.length === tokens.length && marks.every((mark, i) => mark.confidence === 1 && mark.end > mark.start &&
        (!i || marks[i - 1].end === mark.start)), 'Missing or disordered native marks for ' + language)
      rows.push({ language, line: line.length > 100 ? '400-character middle token' : line,
        duration: audio.duration, words: tokens.length, native: marks.filter(mark => mark.confidence === 1).length })
    }
    record('unusualTokens', rows)

    // Diagnostic only. A media-clock test excludes processing latency and
    // speaker hardware. Quantify the lookahead of the two compressor stages.
    const ctx = new OfflineAudioContext(1, 48_000, 48_000)
    const impulse = ctx.createBuffer(1, 48_000, 48_000)
    impulse.getChannelData(0)[12_000] = 0.3
    const source = ctx.createBufferSource()
    source.buffer = impulse
    source.connect(ctx.createDynamicsCompressor()).connect(ctx.createDynamicsCompressor()).connect(ctx.destination)
    source.start()
    const rendered = await ctx.startRendering()
    const first = rendered.getChannelData(0).findIndex(v => Math.abs(v) > 0.001)
    expect(first >= 12_000, 'The compressor test lost its impulse')
    record('compressorLookaheadMs', (first - 12_000) / 48)

    // Cancel after the model has entered inference, then switch engines.
    const ctrl = new AbortController()
    const input = prepare(sample).tokens.slice(0, 80)
    let start
    const outcome = await speech.synthesize(input, {
      voice: 'af_msa', signal: ctrl.signal,
      onProgress: message => {
        if (!message.startsWith('Narrating with')) return
        start = performance.now()
        ctrl.abort()
      },
    }).catch(error => error.name)
    expect(outcome === 'AbortError' && start != null, 'The abandoned neural passage was not canceled')
    const alternate = await speech.synthesize(input.slice(0, 11), { voice: 'instant-en', documentId: 'alternate' })
    expect(alternate.cache === 'generated' && alternate.source === 'espeak', 'Engine switch did not synthesize a fresh clip')
    record('abortAndSwitch', {
      canceled: outcome === 'AbortError', alternate: alternate.source,
      ms: Math.round(performance.now() - start), duration: alternate.duration,
    })
    await speech.clearSpeechCache()
    await speech.removeAllVoices()
    return { results, failures }
  })
  if (errors.length || external.length) throw Error(JSON.stringify({ errors, external }))
  const data = { browser: browser.version(), externalRequests: external.length, ...report }
  await writeFile(resolve(measurements, 'player.json'), JSON.stringify(data, null, 2))
  if (report.failures.length) throw Error(report.failures.join('\n'))
  console.log('Player and narration checks passed. No external requests.')
} finally {
  clearTimeout(watchdog)
  await browser.close()
  server.close()
}
