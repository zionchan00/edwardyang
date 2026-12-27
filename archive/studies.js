// Editorial studies point to stable passage IDs and book photographs. Resolve
// ownership at display time so local catalog changes never break citations.
const research=(()=>{
  if(selection)return {}
  const lenses={all:'All',scenes:'Scenes',time:'Ideas over time',voices:'Perspectives',making:'Creative process',debates:'Interpretations'}
  const descriptions={
    scenes:'Find the scene you remember. Follow it back to a page, a voice or a decision on set.',
    time:'Follow a question through Yang’s diaries, letters and essays. Dates refer to the writing or publication. Ranges preserve uncertainty.',
    voices:'Put Yang, his collaborators and his critics side by side. Choose any two accounts to compare.',
    making:'Follow a scene through the surviving records, from early notes and drawings to decisions in the cutting room.',
    debates:'Where could another reading change what you see? Compare two accounts, then return to the sources.'
  }
  const roles={yang:'Director',collaborators:'Collaborator',critics:'Critic',editors:'Archive'}
  const sources=new Map()
  for(const page of organization.pages.values()){
    for(const part of page.entries)for(const uid of part.units)sources.set(uid,{page,part})
    sources.set('scan-'+page.frame,{page})
  }
  const sourceId=e=>e.unit||'scan-'+e.frame
  const evidenceById=new Map()
  const filmList=s=>s.films||(s.film?[s.film]:[])
  const dateRange=s=>[s.evidence[0].date,s.evidence.at(-1).date].join(' → ')
  const context=s=>filmList(s).join('  ×  ')||dateRange(s)
  const terms=new Map()
  for(const s of studies){
    for(const e of s.evidence){
      const id=sourceId(e)
      if(!evidenceById.has(id))evidenceById.set(id,[])
      evidenceById.get(id).push(s)
    }
    terms.set(s,[s.title,s.question,s.intro,filmList(s).map(k=>facets.films[k]),
      s.subjects.map(k=>facets.subjects[k]),s.evidence.map(e=>[e.speaker,names[e.speaker],e.label,e.note,e.stage,e.date])]
      .flat(Infinity).filter(Boolean).join(' ').toLowerCase())
  }
  const params=()=>new URLSearchParams(location.hash.split('?')[1])
  const lensOf=k=>Object.hasOwn(lenses,k)?k:'all'
  function filters(p){
    const known=k=>Object.hasOwn(facets[k+'s'],p.get(k))?p.get(k):''
    return {film:known('film'),subject:known('subject'),q:p.get('q')||''}
  }
  function route(path,state={}){
    const data=new URLSearchParams()
    for(const [k,v] of Object.entries(state))if(v)data.set(k,v)
    return 'connections'+(path&&path!=='all'?'/'+path:'')+(data.size?'?'+data:'')
  }
  const open=(s,lens,state)=>route('study/'+s.id,{from:lens==='all'?'':lens,...state})
  const matches=(s,{film,subject,q,voice})=>(!film||filmList(s).includes(film))&&
    (!subject||s.subjects.includes(subject))&&(!voice||s.evidence.some(e=>e.role===voice))&&
    (!q||terms.get(s).includes(q.trim().toLowerCase()))
  const inLens=(s,k)=>k==='all'||s.lenses.includes(k)
  function options(choices,selected){
    return choices.map(([k,v])=>`<option value="${esc(k)}" ${k===selected?'selected':''}>${esc(v)}</option>`).join('')
  }
  function searchLinks(state){
    if(!state.q.trim()&&!state.film&&!state.subject)return ''
    const relevant=studies.filter(s=>matches(s,state))
    if(!relevant.length)return ''
    const {q,film,subject}=state
    return `<div class="studyHits"><b>Connections</b>
      ${relevant.slice(0,2).map(s=>link(open(s),esc(s.title)+' ↗')).join('')}
      ${relevant.length>2?link(route('',{q,film,subject}),'Explore more '+icon('right',14)):''}</div>`
  }
  function detailLine(s,lens){
    if(lens==='debates'&&s.compare)return s.compare.map(id=>s.evidence.find(e=>sourceId(e)===id).speaker).join(' & ')
    if(lens==='voices')return [...new Set(s.evidence.map(e=>e.speaker))].join(' · ')
    if(lens==='making')return [...new Set(s.evidence.map(e=>e.stage).filter(Boolean))].join(' → ')
    return ''
  }
  function results(list,lens,state){
    return `<div class="studyList">${list.map(s=>link(open(s,lens,state),
      `<img loading="lazy" alt="" src="${thumb(s.cover)}">
       <div><span class="studyKicker">${esc(context(s))}</span>
       <h3>${esc(s.title)}</h3><p>${esc(s.question)}</p>
       ${detailLine(s,lens)?`<div class="studyLine">${esc(detailLine(s,lens))}</div>`:''}</div>${icon('right',17)}`,'studyRow')).join('')}</div>`
  }
  function related(list,title){
    if(!list.length)return ''
    return `<section class="studyRelated"><div class="between"><h2>${title}</h2>${link('connections','All connections '+icon('right',15))}</div>
      ${results(list.slice(0,4),'all')}
      ${list.length>4?`<details><summary>Show ${list.length-4} more</summary>${results(list.slice(4),'all')}</details>`:''}</section>`
  }
  function byKey(kind,key){
    const list=studies.filter(s=>kind==='film'?filmList(s).includes(key):
      kind==='person'?s.evidence.some(e=>e.speaker===key):s.subjects.some(k=>facets.subjects[k][0].toLowerCase()===key.toLowerCase()))
    return related(list,'Connections')
  }
  function forWork(w){
    const ids=new Set(w.units.map(u=>u.unit_id))
    const frames=new Set(w.source_pages.map(frameOf))
    return related(studies.filter(s=>s.evidence.some(e=>ids.has(e.unit)||frames.has(e.frame))),'From this reading')
  }
  function atPassage(u){
    const items=new Set(u.provenance.flatMap(p=>evidenceById.get(p.uid||u.unit_id)||[]))
    return [...items].map(s=>link(open(s),icon('link',14)+esc(s.title))).join('')
  }

  // Either side of a personal comparison can be a passage or an entire scan.
  const pending=()=>sources.has(session.compare)?session.compare:''
  function pinButton(id,css='inline'){
    if(!sources.has(id))return ''
    const label=pending()===id?'Remove from comparison':pending()?'Compare with first':'Compare'
    return button('pair:'+id,icon('spread',15)+'<span>'+label+'</span>',css,label)
  }
  function pin(id){
    if(!sources.has(id))return
    const left=pending()
    session.compare=left?'':id
    remember()
    if(left&&left!==id){
      dialog.close()
      go(route('compare',{left,right:id}))
      return
    }
    for(const el of document.querySelectorAll('[data-action^="pair:"]')){
      el.outerHTML=pinButton(el.dataset.action.slice(5),el.className)
    }
    if($('#studyPending'))$('#studyPending').innerHTML=pinSummary()
    if(!dialog.open)notify(left?'Comparison cleared.':'First source saved. Choose Compare on another passage or scan.')
  }
  function pinSummary(){
    const id=pending()
    if(!id)return ''
    const {page,part}=sources.get(id)
    const label=esc(page.book.name+' · '+(page.folio?'p. '+page.folio:pageName(page.pid)))
    return `<div class="studyHits"><b>Comparing</b>${part?link(workPath(part.current,id),label):button('scan:'+page.frame,label,'inline')}
      ${button('search','Find another source '+icon('search',16),'inline')}${pinButton(id)}</div>`
  }
  function home(lens){
    const state=filters(params())
    return `<section id="studyIndex" data-lens="${lens}">
      <div class="between studyHead"><h1>Connections</h1>${link('connections/film','Films, people &amp; topics '+icon('right',16))}</div>
      <div id="studyPending">${pinSummary()}</div>
      <div class="studyTabs" role="navigation" aria-label="Browse connections"></div>
      ${lens==='all'?feature():`<p class="studyGuide">${descriptions[lens]}</p>`}
      <div class="studyFilters">
        <label>${icon('search',19)}<input type="search" value="${esc(state.q)}" aria-label="Search connections" placeholder="Scene, name or idea"></label>
        <select aria-label="Film" data-field="film"></select>
        <select aria-label="Subject" data-field="subject"></select>
      </div>
      <div class="between studyCount"><span role="status"></span><button data-reset>Clear filters ${icon('close',14)}</button></div>
      <div id="studyResults"></div>
      <div class="studyFoot"><h2>Read across the books</h2>
        <p>Choose <b>Compare</b> on any two passages or scans to read them together. Your first choice stays on this device.</p>
        ${link('books','Browse the books '+icon('right',16))} ${link('connections/film','Explore the editorial paths '+icon('right',16))}</div>
    </section>`
  }
  function feature(){
    const s=studies.find(s=>s.id==='two-photographers')
    if(!s)return ''
    return link(open(s),`<div>${still('lens')}</div><div><span class="studyKicker">${esc(context(s))}</span>
      <h2>${esc(s.question)}</h2><p>One photographer chases a face he caught by chance. Another takes pictures of the backs of people’s heads.</p>
      <span class="btn primary">Compare accounts ${icon('right',16)}</span></div>`,'studyFeature')
  }
  function bindIndex(root){
    const get=q=>root.querySelector(q),lens=root.dataset.lens
    const state=filters(params())
    const within=studies.filter(s=>inLens(s,lens))
    function draw(){
      const chosen=studies.filter(s=>matches(s,state))
      const list=chosen.filter(s=>inLens(s,lens))
      const filtered=!!(state.q||state.film||state.subject)
      const feature=get('.studyFeature')
      if(feature)feature.hidden=filtered
      get('.studyTabs').innerHTML=Object.entries(lenses).map(([k,name])=>
        `<a href="#${esc(route(k,state))}" ${k===lens?'aria-current="page"':''}>${name} <small>${chosen.filter(s=>inLens(s,k)).length}</small></a>`).join('')
      for(const el of root.querySelectorAll('[data-field]')){
        const key=el.dataset.field
        const entries=Object.entries(facets[key+'s']).filter(([k])=>state[key]===k||within.some(s=>matches(s,{...state,[key]:k})))
        el.innerHTML=options([['','All '+key+'s'],...entries.map(([k,[v]])=>[k,v])],state[key])
        el.disabled=!entries.length
      }
      get('[data-reset]').hidden=!filtered
      get('[role=status]').textContent=list.length+(list.length===1?' study':' studies')+' · Includes film endings'
      get('#studyResults').innerHTML=list.length?results(list,lens,state):
        `<div class="studyEmpty"><h3>No matches here.</h3>${chosen.length?link(route('',state),'See matches in all connections'):link('connections','Show all connections')}</div>`
      if(location.hash!=='#'+route(lens,state))history.replaceState(null,'','#'+route(lens,state))
    }
    get('input').oninput=e=>{state.q=e.target.value;draw()}
    for(const el of root.querySelectorAll('[data-field]'))el.onchange=()=>{state[el.dataset.field]=el.value;draw()}
    get('[data-reset]').onclick=()=>{get('input').value='';Object.assign(state,{q:'',film:'',subject:''});draw();get('input').focus()}
    draw()
  }

  function personal(id){
    const {part,page}=sources.get(id)
    if(!part)return {frame:page.frame,label:titleAt(page.frame),speaker:page.book.name}
    return {unit:id,label:workTitle(part.current),speaker:titles[part.current]?.by||page.book.name}
  }
  function more(s){
    const films=filmList(s)
    const relatedStudies=studies.filter(other=>other!==s&&(
      films.length?filmList(other).some(k=>films.includes(k)):
        other.subjects.some(k=>s.subjects.includes(k))))
    const adjacent=studies.find(other=>other!==s&&other.subjects.includes(s.subjects[0])&&!relatedStudies.includes(other))
    const next=[...relatedStudies.slice(0,adjacent?3:4),...(adjacent?[adjacent]:[])]
    return `<div class="studyHits"><b>In the books</b>
      ${films.map(k=>link('connections/film/'+encodeURIComponent(k),esc(k)+' ↗')).join('')}
      ${s.subjects.map(k=>link('books?subject='+k,esc(facets.subjects[k][0])+' ↗')).join('')}</div>
      ${related(next,'Keep exploring')}`
  }
  function detail(study,items,lens){
    const back=route(lens,study?filters(params()):{})
    const title=study?study.question:'Compare sources'
    return `<section id="studyDetail" class="workText" data-study="${study?.id||''}">
      <div class="between studyCrumb">${link(back,icon('left',15)+(lens==='all'?'Connections':lenses[lens]))}
        <button data-copy>${icon('link',15)} ${hosted?'Copy link':'Copy public link'}</button></div>
      <div class="studyTitle">
        ${study?`<div class="studyKicker">${esc(context(study))} · ${esc(study.title)}</div>`:''}
        <h1>${esc(title)}</h1>
        ${study?`<p>${esc(study.intro)}</p>`:''}
      </div>
      <div class="between studyTools">
        ${study?`<div class="switchMode" aria-label="Arrangement">
          <button data-layout="sequence">${study.lenses.includes('time')?'Timeline':lens==='making'?'Stages':'All sources'} · ${items.length}</button>
          <button data-layout="pair">${icon('spread',15)} <span class="widePair">Side by side</span><span class="narrowPair">Compare</span></button></div>`:link('books','Choose more sources '+icon('right',15))}
        ${items.some(e=>e.unit)?`<div class="switchMode" aria-label="Passage language">
          <button data-lang="en">English</button><button data-lang="zh">中文</button><button data-lang="both">Parallel</button></div>`:''}
      </div>
      ${study?'<p class="studyKey">Introductions and notes are editorial. The passages below them come from the books.</p>':''}
      <div class="studyJump" aria-label="Jump to a source" role="navigation"></div>
      <div data-evidence></div>
      ${study?more(study):''}
    </section>`
  }
  function view(kind,key){
    const p=params()
    if(kind==='study'){
      const s=studies.find(s=>s.id===key)
      if(s)return detail(s,s.evidence,lensOf(p.get('from')))
    }else if(kind==='compare'){
      const ids=[p.get('left'),p.get('right')]
      if(ids.every(id=>sources.has(id))&&ids[0]!==ids[1])return detail(null,ids.map(personal),'all')
    }else return home(lensOf(kind))
    return `<div class="studyEmpty"><h2>This connection is unavailable.</h2>${link('connections','Browse all connections')}</div>`
  }

  // The same paragraph and continuation rules as Reader, including corrected
  // translations. A hint selects the relevant sentences in a long passage.
  function lines(u,lang){
    return u.sides?u.sides[lang].flatMap(part=>lines(part,lang)):
      readingRuns(u,lang).map(line=>line.map(run=>run.text).join(''))
  }
  function excerpt(text,anchor,limit){
    if(text.length<=limit)return text
    const pos=anchor?text.toLowerCase().indexOf(anchor.toLowerCase()):0
    // A local correction can change either hint. Keep the full passage in view.
    if(pos<0)return text
    const boundaries=[0,...Array.from(text.matchAll(/(?:[.!?][”’"']?\s+|[。！？][」』]?)/g),m=>m.index+m[0].length),text.length]
    let from=boundaries.filter(n=>n<=pos).at(-1),to=boundaries.find(n=>n>pos)
    while(to<text.length&&boundaries[boundaries.indexOf(to)+1]-from<=limit)to=boundaries[boundaries.indexOf(to)+1]
    while(from>0&&to-boundaries[boundaries.indexOf(from)-1]<=limit)from=boundaries[boundaries.indexOf(from)-1]
    return (from?'… ':'')+text.slice(from,to).trim()+(to<text.length?' …':'')
  }
  function passageText(u,e,lang,full){
    const langs=lang==='both'?['en','zh']:[lang]
    let clipped=false
    const html=langs.map(k=>{
      const chinese=k==='zh'
      const paragraphs=lines(u,k)
      const text=paragraphs.join(chinese?'':' ')
      const short=lang==='both'?text:excerpt(text,chinese?e.anchorZh:e.anchor,chinese?175:410)
      const body=full||short===text?paragraphs:[short]
      if(short!==text)clipped=true
      const locale=chinese?(u.lang==='zh_simp'?'zh-Hans':'zh-Hant'):'en'
      return `<div class="studyText" lang="${locale}">${body.length?body.map(line=>`<p>${esc(line)}</p>`).join(''):'<p>See original scan</p>'}</div>`
    }).join('')
    return html+(clipped?`<button class="inline" data-expand aria-expanded="${full}">${full?'Show less':'Full passage'} ${icon(full?'minus':'plus',14)}</button>`:'')
  }
  function citation(e){
    const {page,part}=sources.get(sourceId(e))
    const where=part?(page.folio?'p. '+page.folio:pageName(page.pid)):sourcePage(page.frame)
    const title=part?workTitle(part.current):titleAt(page.frame)
    return `<div class="studyCite">
      ${button('scan:'+page.frame,`<img alt="" loading="lazy" src="${thumb(page.frame)}">`,'studyThumb','View scan · '+title)}
      <div><div>${esc([page.book.name,where].filter(Boolean).join(' · '))}</div>
      <strong>${esc(title)}</strong>
      <div class="flex">
        ${part?link(workPath(part.current,e.unit),'Read in context '+icon('right',14)):''}
        ${button('scan:'+page.frame,icon('expand',14)+' Scan','inline')}
        ${part?link(routeProof(workById.get(part.current),page.pid,e.unit),icon('pen',14)+' Review'):''}
      </div></div></div>`
  }
  function card(e,idx,items,pair,side){
    const id=sourceId(e),data=sources.get(id)
    const stage=[e.date,e.stage].filter(Boolean).join(' · ')
    const select=pair&&items.length>2?`<select data-side="${side}" aria-label="${side?'Right':'Left'} source">${options(
      items.map((it,i)=>[sourceId(it),fmt(i+1)+' · '+(it.date||it.speaker)+' · '+it.label]),id)}</select>`:''
    return `<article class="studySource" tabindex="-1" data-id="${id}">
      ${select}
      <div class="studyNote">
        ${e.role?`<div class="studyStep"><span>${fmt(idx+1)}</span>${esc(stage||roles[e.role])}</div>`:''}
        <h3>${esc(e.label)}</h3>
        <div class="studySpeaker">${esc(e.speaker)}${e.role&&stage&&e.role!=='editors'?`<span> · ${roles[e.role]}</span>`:''}</div>
        ${e.note?`<p>${esc(e.note)}</p>`:''}
        ${!pair?`<button class="inline" data-against="${id}">${icon('spread',15)} Compare with…</button>`:''}
      </div>
      <div class="studyDocument">
        ${data.part?'<div data-passage>Opening passage…</div>':
          button('scan:'+data.page.frame,`<img alt="${esc(e.label)}" src="${url(data.page.frame)}">`,'studyPlate','Enlarge scan')}
        ${citation(e)}
      </div>
    </article>`
  }
  function bindDetail(root){
    applyType(root)
    const get=q=>root.querySelector(q), p=params()
    const s=studies.find(s=>s.id===root.dataset.study)
    const items=s?s.evidence:[p.get('left'),p.get('right')].map(personal)
    const ids=items.map(sourceId)
    const lens=lensOf(p.get('from'))
    const compare=s?.compare
    const first=sourceId(items.find(e=>e.role==='yang')||items[0])
    const different=id=>{
      const speaker=items[ids.indexOf(id)].speaker
      const other=items.find(e=>e.speaker!==speaker&&e.role!=='editors')||items.find(e=>e.speaker!==speaker)
      return other?sourceId(other):ids.find(other=>other!==id)
    }
    const defaultPair=lens==='voices'||lens==='debates'||lens==='all'&&compare
    let pair=!s||p.get('view')==='pair'||!p.has('view')&&!!defaultPair
    const sides=compare&&lens!=='voices'?[...compare]:[first,s?.lenses.includes('time')?ids.at(-1):different(first)]
    if(p.get('a')!==p.get('b')&&['a','b'].every(k=>ids.includes(p.get(k))))sides.splice(0,2,p.get('a'),p.get('b'))
    const langName=value=>['en','zh','both'].includes(value)?value:null
    let lang=langName(p.get('lang'))||langName(session.mode)||'en'
    const container=get('[data-evidence]')
    const loaded=new Map()
    function updateURL(){
      if(s){
        p.set('view',pair?'pair':'sequence')
        if(pair){p.set('a',sides[0]);p.set('b',sides[1])}
        else{p.delete('a');p.delete('b')}
      }
      p.set('lang',lang)
      history.replaceState(null,'',location.hash.split('?')[0]+'?'+p)
    }
    async function showText(node,e){
      const {part}=sources.get(e.unit)
      const key=part.current
      try{
        if(!loaded.has(key))loaded.set(key,readRecord(workById.get(key)))
        const work=await loaded.get(key)
        if(!node.isConnected)return
        const raw=work.units.find(u=>u.unit_id===e.unit)
        if(!raw)throw Error('This passage could not be found in the current section.')
        const plan=work.plan||readingOrder[key]||{}
        const group=composeReading(work.units,plan,!!plan.variant?.includes(e.unit))
        const u=group.find(u=>u.unit_id===e.unit||u.provenance.some(pr=>pr.uid===e.unit))||raw
        const display=expanded=>{
          node.innerHTML=`<div class="studyStatus">Passage · ${unitStatus(raw)}</div>`+passageText(u,e,lang,expanded)
          const toggle=node.querySelector('[data-expand]')
          if(toggle)toggle.onclick=()=>display(!expanded)
        }
        display(!s)
      }catch(error){
        loaded.delete(key)
        node.textContent=error.message
      }
    }
    function draw(){
      for(const el of root.querySelectorAll('[data-layout]'))el.setAttribute('aria-pressed',String(pair===(el.dataset.layout==='pair')))
      for(const el of root.querySelectorAll('[data-lang]'))el.setAttribute('aria-pressed',String(lang===el.dataset.lang))
      container.className=pair?'studyPair':'studySequence'
      const shown=pair?sides:ids
      const jump=get('.studyJump')
      const dated=s?.lenses.includes('time')
      jump.hidden=!pair&&!dated&&lens!=='making'
      jump.classList.toggle('jumpPair',pair)
      jump.innerHTML=shown.map((id,i)=>{
        const e=items[ids.indexOf(id)]
        const name=pair?(dated?e.date:e.speaker):dated?e.date:e.stage||e.speaker
        return `<button data-jump="${i}" title="${esc(e.label)}"><b>${pair?['A','B'][i]:fmt(i+1)}</b><span>${esc(name)}</span></button>`
      }).join('')
      container.innerHTML=shown.map((id,i)=>card(items[ids.indexOf(id)],ids.indexOf(id),items,pair,i)).join('')
      for(const el of container.querySelectorAll('[data-passage]'))showText(el,items[ids.indexOf(el.closest('article').dataset.id)])
    }
    root.onclick=event=>{
      const control=event.target.closest('button')
      if(!control)return
      const data=control.dataset
      if(data.jump!==undefined){
        const target=container.children[Number(data.jump)]
        target.focus({preventScroll:true})
        target.scrollIntoView({block:'start'})
        return
      }
      if(data.lang)lang=data.lang
      else if(data.layout)pair=data.layout==='pair'
      else if(data.against){
        sides[0]=data.against
        if(sides[1]===sides[0])sides[1]=different(sides[0])
        pair=true
      }else return
      updateURL()
      draw()
      if(data.against){
        get('.studyTools').scrollIntoView({block:'start'})
        const right=get('[data-side="1"]')
        if(matchMedia('(max-width:720px)').matches)right.closest('article').scrollIntoView({block:'start'})
        right.focus({preventScroll:true})
      }
    }
    container.onchange=event=>{
      const {side}=event.target.dataset
      if(side===undefined)return
      const opposite=1-Number(side)
      if(sides[opposite]===event.target.value)sides[opposite]=sides[side]
      sides[side]=event.target.value
      updateURL()
      draw()
      get(`[data-side="${side}"]`).focus({preventScroll:true})
    }
    get('[data-copy]').onclick=async()=>{
      updateURL()
      // Source IDs are portable. Never put a local filesystem path or
      // workshop address on someone else's clipboard.
      const target=hosted?location.href:'https://zionchan00.github.io/edwardyang/'+location.hash
      try{await navigator.clipboard.writeText(target);notify('Link copied.')}
      catch{
        popup('Copy this link',`<input class="studyLink" aria-label="Link" readonly value="${esc(target)}">`)
        dialog.querySelector('input').select()
      }
    }
    draw()
  }
  function bind(root){
    const index=root.querySelector('#studyIndex'), detail=root.querySelector('#studyDetail')
    if(index)bindIndex(index)
    if(detail)bindDetail(detail)
  }
  return {view,bind,atPassage,forWork,byKey,pinButton,pin,searchLinks}
})()
