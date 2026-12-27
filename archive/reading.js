// Plain text for reading only. Review and exports use the original transcription.
const {cleanReadingText, readingParagraphs, composeReading, readingRuns, joinReading} = (() => {
  const prose = new Set(['paragraph', 'qa_answer', 'qa_question', 'manuscript_diplomatic', 'quote_block', 'footnote'])
  const verse = new Set(['IMG_1815_S_b03', 'IMG_2242_S_b00'])
  const segmenters = new Map()

  function clean(text) {
    let s = (text || '').replace(/\r\n?/g, '\n')
      .replace(/<del>[\s\S]*?<\/del>/gi, '')
      .replace(/([a-z]{2,})\[\?\](?=[a-z]{2,})/gi, '$1 ')
      .replace(/\[\?\]/g, '')
      .replace(/\[blank column\]/gi, '\n')
    // Two passes cover a nested insertion in the play (IMG_1844). Preserve citations.
    for (let i = 0; i < 2 && /\[(?:ins|補)/.test(s); i++) {
      s = s.replace(/\[(?:ins(?: \(\w+\))?:|補：)([^\[\]]*)\]/g, (_, addition) => addition.trim())
    }
    return s.replace(/ {2,}/g, ' ').replace(/ +([,.;:!?，。！？、；：])/g, '$1').trim()
  }

  function join(left, right) {
    if (!left || !right) return left || right
    // Keep printed hyphens. A join between Chinese characters needs no space.
    const tight = /[-‐‑（「『《]$/.test(left) || /^[,.;!?，。！？、；：）」』》]/.test(right)
      || (/[\p{Script=Han}，。！？、：；」』》]$/u.test(left) && /^[\p{Script=Han}（「『《]/u.test(right))
    return left + (tight ? '' : ' ') + right
  }

  function cleanReadingText(text) {
    return clean(text).split(/\n+/).map(s => s.trim()).reduce(join, '')
  }

  // Preserve the writer's spelling. These are local spacing errors on the first typescript.
  function diary(text, lang) {
    if (lang === 'zh') return text.replace('受到[ins: by]控制', '受到控制')
    return text.replace('by [ins: by]', 'by')
      .replace(/through\n(?:<del>\[\?\]<\/del>)? *out the hist/, 'throughout the hist')
      .replace('commer ce', 'commerce').replace('East ern', 'Eastern')
      .replace('" La Soufriere"', '"La Soufriere"')
      .replace('question,"How', 'question, "How').replace('" Politics', '"Politics')
      .replace('your work?\nHow or what', 'your work? How or what')
  }

  const item = /^(?:[-•○●◎△①-⑳]|\d+([.)、]|\s)|[A-Z]\.\s|[一二三四五六七八九十]+、|[^:：\n]{1,26}[:：])/
  const date = /^(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{2,4}年\d{1,2}月\d{1,2}日)$/
  function wrapped(left, right, lang) {
    if (date.test(left) || date.test(right) || item.test(right) || /^\s/.test(right)) return false
    if (/[.!?。！？…:：;；][”’"」』)]*$/.test(left) || /^(?:Dear |Sincerely|Yours )/i.test(left)) return false
    if (lang === 'zh') return left.length >= 15 || /[，、]$/.test(left)
    return left.length >= 42 || /[-‐‑]$/.test(left) || /^[a-z]/.test(right)
  }

  // Segment only long stretches of prose. Keep punctuation with its sentence
  // and buffer abbreviations even on browsers whose segmenter splits after Mr.
  const abbreviation = /(?:^|[^\p{L}])(?:Mr|Mrs|Ms|Dr|Prof|St|No|Vol|Fig|pp?|vs|etc|[A-Z])\.\s*$/iu
  function divide(s, lang) {
    const limit = lang === 'zh' ? 260 : 620
    if (s.length <= limit) return [s]
    let sentences
    if (typeof Intl.Segmenter === 'function') {
      if (!segmenters.has(lang)) segmenters.set(lang, new Intl.Segmenter(lang, {granularity:'sentence'}))
      sentences = Array.from(segmenters.get(lang).segment(s), part => part.segment)
    } else {
      sentences = s.split(/(?<=[。！？])(?=[^」』”])|(?<=[.!?])(?=\s+[A-Z“‘"])/)
    }
    const parts = []
    let paragraph = '', count = 0
    for (const sentence of sentences) {
      if (paragraph.length > limit * .4 && paragraph.length + sentence.length > limit * 1.2 && !abbreviation.test(paragraph)) {
        parts.push(paragraph.trim())
        paragraph = ''
        count = 0
      }
      paragraph += sentence
      if (abbreviation.test(sentence)) continue
      count++
      if (paragraph.length >= limit * .65 || count >= 5) {
        parts.push(paragraph.trim())
        paragraph = ''
        count = 0
      }
    }
    if (parts.length && paragraph.trim().length < limit * .18) {
      parts[parts.length - 1] = join(parts.at(-1), paragraph.trim())
    } else if (paragraph.trim()) parts.push(paragraph.trim())
    return parts
  }

  function readingParagraphs(text, lang, role = 'paragraph', unitId = '') {
    const s = clean(unitId === 'IMG_1970_S_b03' && text ? diary(text, lang) : text)
    if (!s) return []
    const blocks = s.split(/\n(?:[ \t]*\n)+/).map(t => t.trim()).filter(Boolean)
    if (!prose.has(role) || verse.has(unitId)) return blocks
    return blocks.flatMap(block => {
      const lines = block.split('\n')
      // Keep the columns of credits, shot lists, addresses and scene breakdowns.
      if (/[|｜\t]/.test(block) || lines.length > 1 && lines.every(line => item.test(line))) return [block]
      const paragraphs = []
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim()
        if (i && wrapped(lines[i-1].trim(), lines[i], lang)) {
          paragraphs[paragraphs.length - 1] = join(paragraphs.at(-1), line)
        } else paragraphs.push(line)
      }
      return paragraphs.flatMap(p => divide(p, lang))
    })
  }

  // The two ends of a verified page break. Only remove a hyphen when the
  // photographed word was split here. Ordinary line breaks still use join().
  function joinReading(first, second, lang, id, boundary = '') {
    let a = (first || '').trimEnd(), b = (second || '').trimStart()
    // A repeat capture of folio 56 was stitched into the answer on 57.
    // Match both edges so a corrected transcription passes through intact.
    if (id === 'IMG_2015_S_b04') {
      const [end,start] = lang === 'en'
        ? [' major stage, time moves fast,', 'The original concept was ']
        : ['大的阶段，时间很快，', '原先的构想是以']
      if (a.includes(end) && b.includes(start)) {
        a = a.slice(0,a.indexOf(end))
        b = b.slice(b.indexOf(start)+start.length)
      }
    }
    if (lang === 'en') {
      if (/\b(?:re|War|some|Confu|intro|Tai|pres)-$/.test(a) && /^-?[a-z]/.test(b)) {
        return a.slice(0, -1) + boundary + b.replace(/^-/, '')
      }
      if (a.endsWith('make it hea—') && b.startsWith('...healthy')) a = a.slice(0, -5)
      b = b.replace(/^\.\.\.(?=[a-z])/, '')
    }
    const line = join(a,b)
    return line.slice(0, line.length - b.length) + boundary + b
  }

  // Group only documented sources. Apply the plan after review edits, without
  // changing any unit, credit, page reference or gap in the underlying record.
  function composeReading(units, plan = {}, variant = false) {
    const excluded = new Set([...(plan.titles || []), ...(plan.repeats || [])])
    const selected = units.filter(u => !excluded.has(u.unit_id) &&
      Boolean(plan.variant?.includes(u.unit_id)) === variant)
    const slots = new Map(selected.map((u,i) => [u.unit_id,i]))
    function group(ids, merge) {
      const positions = ids.map(id => slots.get(id))
      if (!positions.every(i => selected[i])) return
      const card = merge(positions.map(i => selected[i]))
      for (const i of positions) selected[i] = null
      selected[Math.min(...positions)] = card
    }
    const sources = (u,side) => u.provenance.map(p => ({uid:u.unit_id, ...p, side}))
    for (const ids of plan.joins || []) {
      group(ids, ([a,b]) => {
        const pages = [...sources(a), ...sources(b)]
        const provenance = a.unit_id === 'IMG_2015_S_b04' ? pages.filter(p => p.page_id !== 'IMG_2016_S') : pages
        return {...a, continuation:b, provenance}
      })
    }
    for (const [en,zh] of plan.pairs || []) {
      group([...en,...zh], parts => {
        const sides = {en:parts.slice(0,en.length),zh:parts.slice(en.length)}
        return {...parts[0], sides, provenance:parts.flatMap((u,i) => sources(u,i < en.length ? 'en' : 'zh'))}
      })
    }
    return selected.filter(Boolean)
  }

  // Carry a page boundary through reflow so either half of the same sentence
  // can be selected for review. The temporary separator never enters the DOM.
  function readingRuns(u, lang) {
    const field = lang + '_text', next = u.continuation
    const boundary = '\uFDD0'
    const text = next ? joinReading(u[field], next[field], lang, u.unit_id, boundary) : u[field]
    let id = u.unit_id
    return readingParagraphs(text, lang, u.role, id).map(line =>
      line.split(boundary).map((text,i) => {
        if (i && next) id = next.unit_id
        return {id,text}
      }))
  }

  return {cleanReadingText, readingParagraphs, composeReading, readingRuns, joinReading}
})()
