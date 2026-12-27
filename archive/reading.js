// Plain text for reading only. Review and exports use the original transcription.
const {cleanReadingText, readingParagraphs} = (() => {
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

  return {cleanReadingText, readingParagraphs}
})()
