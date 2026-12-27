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
