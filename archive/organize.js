// Keep a draft inside the dialog. Only Save and the confirmed reset change the archive.
function organizePage(pid){
  const {book,parts,choices,tags,changed,note=''}=organization.describe(pid)
  const groups={types:'Material',subjects:'Subjects',voices:'Voices',films:'Films'}
  const scan=url(frameOf(pid)), name=pageName(pid)
  const keywords=tags.keywords.join('\n')
  const count=(n,word)=>n+' '+word+(n===1?'':'s')
  const label=(group,key)=>facets[group][key]?.[0]||key
  const section=(part,i)=>{
    const details=[count(part.units,'passage'),count(part.figures,'image')]
    if(part.continues)details.push(count(part.continues,'continuation'))
    const origin=part.moved?choices.find(c=>c.id===part.source):null
    const title=`<span>${esc(part.title)}${origin?`<small>From ${esc(origin.title)}</small>`:''}<small>${details.join(' · ')}</small></span>`
    return parts.length===1?`<div class="orgPart">${title}</div>`:
      `<label class="orgPart"><input type="radio" name="orgPart" value="${i}" ${i===0?'checked':''}>${title}</label>`
  }
  const tagGroup=([group,title])=>{
    const keys=new Set([...Object.keys(facets[group]),...tags[group]])
    return `<details data-group="${group}"><summary><strong>${title}</strong> <span></span></summary>
      <div class="orgOptions">${Array.from(keys,key=>`<label>
        <input type="checkbox" name="${group}" value="${esc(key)}" ${tags[group].includes(key)?'checked':''}>
        <span>${esc(label(group,key))}</span></label>`).join('')}</div></details>`
  }
  popup('Organize page',`<div class="orgPane">
    <figure class="orgPreview">
      <a href="${esc(scan)}" target="_blank" rel="noopener" aria-label="Open the full scan in a new tab">
        <img src="${esc(platePage(pid,true))}" alt="Scanned page ${esc(name)}">
        <span>${icon('expand',16)} Full scan</span>
      </a>
      <figcaption><div class="micro">${esc(name)}</div>${esc(book.name||book)}</figcaption>
    </figure>
    <div class="orgFields">
      ${parts.length?`<fieldset><legend>${parts.length>1?'Choose a section':'Current reading'}</legend>
        ${parts.map(section).join('')}
        <label for="orgDest">Move section to</label>
        <select id="orgDest"></select>
        <div id="orgNew" hidden>
          <label for="orgName">New reading title</label>
          <input type="text" id="orgName" maxlength="240" autocomplete="off">
        </div>
        <label class="orgScope" hidden><input type="checkbox" id="orgTail"><span></span></label>
        <p class="orgHint">Text that spans pages stays with the page where it begins.</p>
      </fieldset>`:''}
      <fieldset><legend>Page tags</legend>
        <p class="orgHint">Choose as many as apply to this page. Other pages keep their tags.</p>
        ${Object.entries(groups).map(tagGroup).join('')}
        <label for="orgKeywords">Keywords <small>· Separate with commas or line breaks</small></label>
        <textarea id="orgKeywords" rows="2" placeholder="e.g. natural light, Taipei">${esc(keywords)}</textarea>
      </fieldset>
      <label for="orgNote">Source or reason for this change <small>· Optional</small></label>
      <textarea id="orgNote" maxlength="2000" rows="2">${esc(note)}</textarea>
      <p class="orgHint">${portable?'Changes are private to this browser.':'Changes are saved to your local workshop.'}</p>
    </div>
  </div>
  <div class="orgFooter">
    <p class="orgSummary" role="status"></p><p class="warn" role="alert"></p>
    <div class="orgActions">
      ${changed?'<button type="button" class="inline" id="orgReset">Restore original…</button>':''}
      <button type="button" class="btn" data-action="close">Cancel</button>
      <button type="button" class="btn primary" id="orgSave" disabled>Save changes</button>
    </div>
  </div>`,'organizeDialog')
  const root=dialog.querySelector('.dialogBody'), get=s=>root.querySelector(s)
  // The archive normally dismisses a dialog when navigating to another reading.
  get('.orgPreview a').onclick=e=>e.stopPropagation()
  get('.orgPreview img').onerror=e=>{
    e.target.onerror=null
    e.target.src=scan
  }
  const dest=get('#orgDest'), input=get('#orgName'), tail=get('#orgTail')
  const save=get('#orgSave'), message=get('.orgSummary'), error=get('[role="alert"]')
  let part, busy=false
  function choosePart(){
    if(!parts.length)return
    part=parts[Number(get('[name="orgPart"]:checked')?.value||0)]
    const options=choices.filter(c=>c.id!==part.current)
    dest.innerHTML=`<option value="">Keep in current reading</option>
      <option value="new">Create a new reading…</option>
      ${part.moved?'<option value="original">Return to original reading</option>':''}
      ${options.length?`<optgroup label="Existing readings in this book">${options.map(c=>`<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('')}</optgroup>`:''}`
    tail.checked=false
    input.value=''
    get('.orgScope span').textContent=`Include the rest of this section from here to the end (${part.tail} pages total)`
  }
  function draft(){
    const destination=dest?.value||''
    const pageTags={}
    for(const group of Object.keys(groups)){
      const selected=Array.from(root.querySelectorAll(`[name="${group}"]:checked`),el=>el.value)
      // Leave index order intact when only the grouping or note changes.
      pageTags[group]=selected.length===tags[group].length&&selected.every(v=>tags[group].includes(v))
        ?tags[group]:selected
    }
    const raw=get('#orgKeywords').value
    pageTags.keywords=raw===keywords?tags.keywords:[...new Set(raw.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean))]
    return {tags:pageTags,note:get('#orgNote').value.trim(),source:destination?part.source:'',destination,
      title:destination==='new'?input.value.trim():'',
      tail:!!destination&&destination!=='original'&&part.tail>1&&tail.checked,reset:false}
  }
  function update(){
    const next=draft(), to=next.destination
    error.textContent=''
    if(part){
      get('#orgNew').hidden=to!=='new'
      get('.orgScope').hidden=!to||to==='original'||part.tail<=1
    }
    for(const group of Object.keys(groups)){
      get(`[data-group="${group}"] summary span`).textContent=
        next.tags[group].map(key=>label(group,key)).join(' · ')||'Add'
    }
    const edited=Object.entries(next.tags).some(([key,list])=>
      tags[key].length!==list.length||list.some(value=>!tags[key].includes(value)))
    const changes=[]
    if(to==='new'&&!next.title)changes.push('Enter a title for the new reading.')
    else if(to){
      const target=to==='original'?'its original reading':`“${next.title||dest.selectedOptions[0].textContent}”`
      changes.push(`Move ${next.tail?part.tail+' pages of this section':'this section on this page only'} to ${target}.`)
    }
    if(edited)changes.push('Update tags on this page.')
    if(next.note!==note&&!edited&&!to)changes.push('Update the note on this page.')
    message.textContent=changes.join(' ')
    save.disabled=busy||!(to||edited||next.note!==note)||(to==='new'&&!next.title)
  }
  async function commit(reset){
    if(busy)return
    const changes=draft()
    if(!reset&&(changes.tags.keywords.length>100||changes.tags.keywords.some(k=>k.length>180))){
      error.textContent='Use up to 100 keywords, each 180 characters or shorter.'
      get('#orgKeywords').focus()
      return
    }
    if(reset){
      if(!window.confirm('Restore all sections and tags on this page and clear its note? Unsaved changes here will be discarded. Other pages will stay as they are.'))return
      changes.reset=true
    }
    busy=true
    save.disabled=true
    error.textContent=''
    try{await organization.save(pid,changes)}
    catch(err){
      busy=false
      update()
      error.textContent=err.message||'Could not save changes. Please try again.'
    }
  }
  root.addEventListener('change',e=>{
    if(e.target.name==='orgPart')choosePart()
    if(e.target===dest)tail.checked=false
    update()
  })
  root.addEventListener('input',e=>{if(e.target.matches('textarea,input[type=text]'))update()})
  save.onclick=()=>commit(false)
  if(changed)get('#orgReset').onclick=()=>commit(true)
  choosePart()
  update()
}
