const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const path=require('node:path')
const source=fs.readFileSync(path.join(__dirname,'organization.js'),'utf8')

// Two essays share one page. The second has a plate and a passage that spans
// two pages. All corrections must stay attached to immutable source IDs.
function model(publishedCatalog={}){
  const pids=['IMG_1000_S','IMG_1001_L','IMG_1001_R']
  const book={id:'test',corpus:'volume',pages:pids.map((p,i)=>[p,i+1])}
  const records=[
    {work_id:'a',book_id:'volume',pages:pids.slice(0,2),units:[{unit_id:'one'},{unit_id:'two'}],figures:[]},
    {work_id:'b',book_id:'volume',pages:pids.slice(1),units:[{unit_id:'three'},{unit_id:'four'}],figures:[{plate_id:'plate'}]}
  ]
  book.printings=records
  const workById=new Map(records.map(w=>[w.work_id,w]))
  const tags={types:['essay'],subjects:[],films:[],voices:[],keywords:[]}
  const humanEdits=Object.create(null)
  const ctx={
    books:[book],workById,humanEdits,selection:false,readingCount:2,publishedCatalog,
    pageIndex:{
      IMG_1000_S:{types:[],parts:{a:{units:['one']}}},
      IMG_1001_L:{types:[],parts:{a:{units:['two']},b:{units:['three'],figures:['plate']}}},
      IMG_1001_R:{types:[],parts:{b:{units:['four'],continues:['three']}}}
    },
    materials:{a:tags,b:tags},facets:{types:{essay:[]},subjects:{},voices:{},films:{}},
    readingOrder:{b:{joins:[['three','four']]}},titles:{a:{en:'First'},b:{en:'Second'}},
    canonicalId:id=>id,readingId:id=>id,frameOf:id=>Number(id.slice(4,8)),workTitle:id=>ctx.titles[id].en,
    saveEdits:async updates=>{for(const row of updates)humanEdits[row.target_key]=row},
    main:{querySelector:()=>null},dialog:{close(){}},window:{scrollY:0},render(){},notify(){},tray:0
  }
  const api=vm.runInNewContext(source+'\n;organization',ctx)
  api.apply()
  return {api,book,tags,record:id=>api.record(workById.get(id),async w=>w)}
}

test('a split on a shared page moves only that section and its plates, preserving the join and deep links',async()=>{
  const {api,book,tags,record}=model()
  const pid='IMG_1001_L'
  const parts=api.describe(pid).parts
  assert.equal(parts.length,2)
  assert.equal(parts[1].tail,2)
  await api.save(pid,{source:'b',destination:'new',title:'New reading',tail:true,tags})
  const id=api.resolve('b','three')
  assert.match(id,/^local_test_/)
  assert.equal(api.resolve('a','two'),'a')
  assert.equal(api.resolve('b','four'),id)
  assert.equal(book.readings.length,2)
  assert.equal((await record('a')).units.length,2)
  assert.equal((await record(id)).figures[0].plate_id,'plate')
  assert.equal((await record(id)).plan.joins.length,1)
  api.apply()
  assert.equal(api.describe(pid).parts[1].title,'New reading')
  await api.undo()
  assert.equal(api.resolve('b','three'),'b')
  assert.ok(!api.describe(pid).changed)
})

test('moving one page keeps the other page in place and drops the broken join',async()=>{
  const {api,record,tags}=model()
  await api.save('IMG_1001_L',{source:'b',destination:'a',tags})
  const a=await record('a'), b=await record('b')
  assert.equal(a.units.length,3)
  assert.equal(b.units.length,1)
  assert.equal(b.plan.joins.length,0)
  assert.equal(api.owner('b','three'),'a')
  assert.equal(api.owner('b','four'),'b')
  await api.save('IMG_1001_L',{reset:true})
  assert.equal((await record('b')).units.length,2)
})

test('keyword changes stay local to a page and reset to the published edition',async()=>{
  const pid='IMG_1000_S'
  const initial={types:['essay'],keywords:['windows'],films:[],subjects:[],voices:[]}
  const {api}=model({[pid]:{tags:initial}})
  await api.save(pid,{tags:{...initial,keywords:['mirrors']},note:'A possible connection'})
  assert.equal(api.describe(pid).tags.keywords[0],'mirrors')
  assert.equal(api.describe('IMG_1001_L').tags.keywords.length,0)
  await api.save(pid,{reset:true})
  assert.equal(api.describe(pid).tags.keywords[0],'windows')
  assert.ok(!api.describe(pid).changed)
})

test('bad page IDs, section memberships, foreign destinations and unknown tags fail before writes',async()=>{
  const {api,tags}=model()
  assert.throws(()=>api.validate('IMG_9999_S',{}))
  assert.throws(()=>api.validate('IMG_1000_S',{moves:{b:{id:'a'}}}))
  assert.throws(()=>api.validate('IMG_1000_S',{moves:{a:{id:'local_elsewhere_01',title:'X'}}}))
  await assert.rejects(api.commit([['IMG_1000_S',{note:'Test'}],['IMG_1001_L',{tags:{...tags,types:['bad']}}]]))
  assert.ok(!api.describe('IMG_1000_S').changed)
})
