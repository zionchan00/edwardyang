const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

const script = fs.readFileSync(path.join(__dirname, 'reading.js'), 'utf8')
function reader(context = {}) {
  const api = vm.runInNewContext(script + '\n;({readingParagraphs, cleanReadingText})', context)
  return {read: (...args) => Array.from(api.readingParagraphs(...args)), clean: api.cleanReadingText}
}
const {read, clean} = reader()

test('the diary reads through typescript wraps, uncertainty and deletions', () => {
  const input = 'The indication of a truly great artist <del>[?]</del>is the selflessness that he has included\n' +
    'in his art, his mind and his soul. This has been proven over and over through\n' +
    '<del>[?]</del> out the hist<del>a</del>ory of mankind.\n\n' +
    'German new wave<del>s</del> filmaker Werner Herzog.'
  assert.deepEqual(read(input, 'en', 'manuscript_diplomatic', 'IMG_1970_S_b03'), [
    'The indication of a truly great artist is the selflessness that he has included in his art, his mind and his soul. This has been proven over and over throughout the history of mankind.',
    'German new wave filmaker Werner Herzog.'
  ])
})

test('local spacing corrections leave other transcriptions alone', () => {
  const text = 'East ern commer ce by [ins: by] " La Soufriere"'
  const diary = 'IMG_1970_S_b03'
  assert.deepEqual(read(text, 'en', 'manuscript_diplomatic', diary), ['Eastern commerce by "La Soufriere"'])
  assert.deepEqual(read('受到[ins: by]控制', 'zh', 'manuscript_diplomatic', diary), ['受到控制'])
  assert.equal(clean('East ern commer ce'), 'East ern commer ce')
})

test('preserve genuine questions, citations, insertions and non-markup brackets', () => {
  assert.equal(clean('Is it [?] true? [1] [Laughs]'), 'Is it true? [1] [Laughs]')
  assert.equal(clean('You are sel[ins: fish]! [ins: [?]]'), 'You are selfish!')
  assert.equal(clean('修[ins: 理了？是[ins: 搞的]嗎？]'), '修理了？是搞的嗎？')
  assert.equal(clean('[ins (pencil): First\nline] <del>x</del>.'), 'First line.')
  assert.equal(clean('Listen[?]without a sound.'), 'Listen without a sound.')
  assert.deepEqual(read('[?][?]', 'en'), [])
})

test('preserve printed Chinese scripts and join soft wraps without added spaces', () => {
  assert.equal(clean('楊德昌留美時期\n英文日記'), '楊德昌留美時期英文日記')
  assert.deepEqual(read('我們常聽到許多形容詞，讀到許多形容詞，這些字眼大部\n份是我們之間的互通感受。\n\n电影。', 'zh'),
    ['我們常聽到許多形容詞，讀到許多形容詞，這些字眼大部份是我們之間的互通感受。','电影。'])
  assert.deepEqual(read('A long-\nstanding friendship.\n\nNext.', 'en'), ['A long-standing friendship.', 'Next.'])
})

test('keep dates, dialogue, verse, list items and addresses on distinct lines', () => {
  for (const [text, role, id] of [
    ['1/12/80\nA note.\n1/18/80\nThe next entry.', 'manuscript_diplomatic'],
    ['1. A very long line from the numbered part of an essay\n2. Its second point', 'manuscript_diplomatic'],
    ['A: One voice speaks with quite a bit to say here\nB: And another?', 'quote_block'],
    ['First line\nsecond line', 'quote_block','IMG_2242_S_b00'],
    ['1985\ntelevision work', 'timeline_entry'],
    ['TO:\nPhilip Dodd\nEditor\nLondon', 'quote_block'],
    ['Dear Mr. Herzog,\nthank you.\nSincerely,\nEdward', 'manuscript_diplomatic']
  ]) assert.equal(read(text, 'en',role,id).join('\n'), text)
})

test('split long prose at sentence boundaries, including prose with existing breaks', () => {
  for (const layout of [read, reader({Intl:{}}).read]) {
    const english = 'Mr. Yang met Dr. Wu in the U.S. before they went to St. Louis. '.repeat(28).trim()
    const paragraphs = layout('1/12/80\n' + english, 'en', 'manuscript_diplomatic')
    assert.equal(paragraphs.shift(), '1/12/80')
    assert.ok(paragraphs.length > 2)
    assert.ok(paragraphs.every(p => !/(Mr|Dr|U\.S|St)\.$/.test(p)))
    assert.equal(paragraphs.join(' '), english)
    const chinese = '他的電影有何特色？我們談到了《一一》。'.repeat(32)
    const chineseParts = layout(chinese, 'zh', 'qa_answer')
    assert.ok(chineseParts.length > 1)
    assert.equal(chineseParts.join(''), chinese)
  }
})

const {composeReading,readingRuns} = vm.runInNewContext(script + '\n;({composeReading,readingRuns})')
const plans = require('./data/reading-order.json')
const corpus = require('../archive_data/all_digital_edition.json')
const works = new Map(corpus.books.flatMap(b => b.works.map(w => [w.work_id, w.units])))
const lines = (card,lang) => (card.sides?.[lang] || [card]).flatMap(u =>
  readingRuns(u,lang).map(line => line.map(r => r.text).join('')))

test('The Green Ray continues from 12 to 14 with the draft on 13 independently selectable', () => {
  const id = 'book1b_selected_writings_w05', units = works.get(id), plan = plans[id]
  const original = JSON.stringify(units)
  const cards = composeReading(units,plan)
  const passage = cards.find(u => u.unit_id === 'IMG_1961_S_b05')
  assert.ok(lines(passage,'en').some(line => line.includes('how, among several romantic prospects,')))
  assert.ok(lines(passage,'zh').some(line => line.includes('如何在好幾個愛情對象中')))
  assert.deepEqual(Array.from(passage.provenance,p => p.folio), ['12','14'])
  const runs = readingRuns(passage,'en').flat()
  assert.equal(runs.find(r => r.text.includes('romantic prospects')).id, 'IMG_1959_S_b00')
  assert.ok(!cards.some(u => u.role === 'manuscript_diplomatic'))
  assert.deepEqual(Array.from(composeReading(units,plan,true),u => u.unit_id), plan.variant)
  assert.equal(JSON.stringify(units),original)
})

test('one English diary typescript and one printed Chinese translation per installment', () => {
  const id = 'book1b_selected_writings_w04'
  const cards = composeReading(works.get(id).slice(1),plans[id])
  assert.deepEqual(Array.from(cards,u => u.unit_id), ['IMG_1970_S_b03','IMG_1968_S_b01','IMG_1963_S_b01'])
  const en = cards.flatMap(c => lines(c,'en')).join(' ')
  assert.equal(en.split('The indication of a truly great artist').length,2)
  assert.doesNotMatch(en,/To judge a truly great artist|\[\?\]|<del>/)
  assert.equal(lines(cards[0],'en').length,10)
  assert.ok(lines(cards[0],'zh').join('').includes(works.get(id)[2].zh_text.slice(0,15)))
  assert.ok(cards[1].provenance.some(p => p.uid === 'IMG_1967_S_b00' && p.side === 'zh'))
})

test('plans resolve to unique sources and preserve every remaining passage and gap exactly once', () => {
  for (const [id,plan] of Object.entries(plans)) {
    const units = works.get(id)
    const ids = new Set(units.filter(u => u.role !== 'archive_hiatus').map(u => u.unit_id))
    const hidden = [...plan.titles||[],...plan.repeats||[]]
    const joins = plan.joins || [], pairs = plan.pairs || []
    const variants = plan.variant || []
    for (const uid of [...hidden,...joins.flat(),...pairs.flat(2),...variants]) assert.ok(ids.has(uid),id+' '+uid)
    const cards = [...composeReading(units,plan),...composeReading(units,plan,true)]
    const reductions = joins.length + pairs.reduce((n,pair) => n+pair.flat().length-1,0)
    assert.equal(cards.length,units.length-hidden.length-reductions,id)
    const originals = []
    for (const c of cards) {
      const source = new Set(c.provenance.map(p => p.uid || c.unit_id))
      originals.push(...source)
      if (c.role === 'archive_hiatus') continue
      for (const lang of ['en','zh']) {
        const text = lines(c,lang).join(' ')
        assert.doesNotMatch(text,/\uFDD0|\[\?\]|<del>|\[ins:/,id+' '+c.unit_id)
      }
    }
    assert.deepEqual(originals.sort(), units.map(u => u.unit_id).filter(uid => !hidden.includes(uid)).sort(),id)
  }
})

test('the Chen Po-wen answer skips the retake inserted inside two transcribed units', () => {
  const id = 'book2_singapore_yellow_2011_w11'
  const cards = composeReading(works.get(id),plans[id])
  const answer = cards.find(u => u.unit_id === 'IMG_2015_S_b04')
  assert.match(lines(answer,'en').join(' '), /yet you see many of his films have long takes/)
  assert.match(lines(answer,'zh').join(''), /但是你会看见他的很多戏都有长镜头/)
  assert.deepEqual(Array.from(answer.provenance,p => p.page_id), ['IMG_2015_S','IMG_2018_S'])
  assert.equal(cards.flatMap(c => lines(c,'zh')).join('').split('请谈谈和他合作的其他作品').length,2)
})
