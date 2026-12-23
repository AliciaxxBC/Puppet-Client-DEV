/* Puppet Client Control Panel: searchable, alphabetical control catalogue. */
(() => {
  "use strict";
  const ROOT=window, STYLE_ID="pc-control-panel-style";
  ROOT.PuppetClientControlPanel?.stop?.();
  const controls=new Map();
  const cardEls=new Map();
  const pendingLoads=new Map();
  const puppeteer=ROOT.PuppetClientPuppeteer;
  let unregisterFeature=null, activeControl=null, activeCleanup=null, api=null;
  let featureApi=null, indexView=null, detailView=null, grid=null, gridScroll=null, search=null;
  let lastSelectedId=null, openToken=0, requestedSection=null;
  let gridPreloadHandler=null, gridFocusHandler=null;
  let targetNameEl=null, targetMetaEl=null, targetPillEl=null, detailBody=null, detailTitle=null, detailTitleRow=null, detailDescription=null, backButton=null, pinButton=null, offMiniPins=null;
  const make=(tag,cls,value)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=String(value);return n;};
  function normaliseKeywords(value){return Array.isArray(value)?value.map(String):[];}
  function entryFor(def){
    const id=String(def.id);
    const title=String(def.title??id);
    const description=String(def.description??"");
    const keywords=normaliseKeywords(def.keywords);
    const mini=def.mini&&typeof def.mini==="object"?def.mini:null;
    return {id,title,description,keywords,mini,mount:typeof def.mount==="function"?def.mount:null,searchText:[title,description,...keywords].join(" ").toLocaleLowerCase()};
  }
  function hasMini(item){return !!(item&&item.mini&&(typeof item.mini.custom==="function"||Array.isArray(item.mini.controls)));}
  function refreshPinButton(){
    if(!pinButton)return;
    const item=activeControl?controls.get(activeControl):null;
    const show=hasMini(item);
    if(pinButton.hidden!==!show)pinButton.hidden=!show;
    const manager=ROOT.PuppetClientMiniControls;
    if(!show){
      if(pinButton.disabled!==true)pinButton.disabled=true;
      if(pinButton.getAttribute?.("aria-pressed")!=="false")pinButton.setAttribute("aria-pressed","false");
      if(pinButton.textContent!=="Pin quick controls")pinButton.textContent="Pin quick controls";
      return;
    }
    const pinned=!!(manager&&typeof manager.isPinned==="function"&&manager.isPinned(item.id));
    const nextDisabled=!(manager&&typeof manager.pin==="function");
    if(pinButton.disabled!==nextDisabled)pinButton.disabled=nextDisabled;
    const pressed=pinned?"true":"false";
    if(pinButton.getAttribute?.("aria-pressed")!==pressed)pinButton.setAttribute("aria-pressed",pressed);
    const label=pinned?"Pinned":"Pin quick controls";
    if(pinButton.textContent!==label)pinButton.textContent=label;
    const hint=(pinned?"Quick controls are pinned. Click to bring them to the front.":"Open this control as a small pinned window.")+" "+item.title;
    if(pinButton.title!==hint)pinButton.title=hint;
    if(pinButton.getAttribute?.("aria-label")!==hint)pinButton.setAttribute("aria-label",hint);
  }
  // The lightweight catalogue is loaded in a core runtime bundle. Control
  // metadata and cards are available before any control implementation loads.
  function loadCatalogue(){
    const catalogue=Array.isArray(ROOT.PuppetClientControlCatalogue)?ROOT.PuppetClientControlCatalogue:[];
    for(const def of catalogue){
      if(!def||typeof def.id!=="string"||!/^[a-z0-9][a-z0-9._-]*$/i.test(def.id))continue;
      if(controls.has(def.id))continue;
      controls.set(def.id,entryFor(def));
    }
  }
  loadCatalogue();
  function selected(){return featureApi?.getSelectedParticipant?.()||null;}
  function setTextIfChanged(node,value){
    if(!node)return;
    const text=String(value);
    if(node.textContent!==text)node.textContent=text;
  }
  function setClassIfChanged(node,value){
    if(node&&node.className!==value)node.className=value;
  }
  function updateTarget(){
    if(!targetNameEl)return;
    const p=selected();
    const nextSelectedId=p&&p.id!=null?String(p.id):null;
    const selectionChanged=lastSelectedId!==nextSelectedId;
    lastSelectedId=nextSelectedId;
    if(p){
      setTextIfChanged(targetNameEl,p.label||p.id);
      setTextIfChanged(targetMetaEl,"Player ID "+p.id+" · "+(p.bonded?"Verified connection":"Tether not verified"));
      setTextIfChanged(targetPillEl,p.bonded?"Connected":"Not verified");
      setClassIfChanged(targetPillEl,"pc-pill "+(p.bonded?"pc-pill--ok":"pc-pill--warn"));
    }else{
      setTextIfChanged(targetNameEl,"No Puppet selected");
      setTextIfChanged(targetMetaEl,"Select a Puppet on Dashboard or in Tethering.");
      setTextIfChanged(targetPillEl,"No target");
      setClassIfChanged(targetPillEl,"pc-pill pc-pill--muted");
    }
    if(targetNameEl.title!==undefined&&targetNameEl.title!==(targetNameEl.textContent||""))targetNameEl.title=targetNameEl.textContent||"";
    // An open control is bound to the previously selected Puppet. If the
    // selection is removed or changes (for example after a role swap), close
    // it so the old Puppet's control state is not left on screen.
    if(selectionChanged && activeControl) close();
  }
  function cardIdFromEvent(event){
    const target=event&&event.target;
    if(!target)return null;
    if(typeof target.closest==="function"){
      try{const card=target.closest("[data-control]");if(card&&card.dataset&&card.dataset.control)return String(card.dataset.control);}catch{}
    }
    let node=target;
    for(let depth=0;node&&depth<6;depth+=1){
      if(node.dataset&&node.dataset.control)return String(node.dataset.control);
      node=node.parentNode||node.parent||null;
    }
    return null;
  }
  function preloadControl(id){
    id=String(id);
    const item=controls.get(id);
    if(!item||item.mount||pendingLoads.has(id))return;
    const runtime=ROOT.PuppetClientRuntime;
    if(!runtime||typeof runtime.preloadControl!=="function")return;
    try{
      const pending=runtime.preloadControl(id);
      if(pending&&typeof pending.catch==="function")pending.catch(()=>{});
    }catch{}
  }
  function createCard(item){
    const b=make("button","pc-control-card");
    b.type="button";
    b.dataset.control=item.id;
    const top=make("span","pc-control-card-top");
    const arrow=make("span","pc-control-card-arrow","›");
    arrow.setAttribute?.("aria-hidden","true");
    const titleEl=make("span","pc-control-card-title",item.title);
    const descEl=make("span","pc-control-card-description",item.description||"Open control");
    top.append(titleEl,arrow);
    b.append(top,descEl);
    b.addEventListener("click",()=>open(item.id));
    return {button:b,titleEl,descEl};
  }
  function updateCard(ref,item){
    const label="Open "+item.title;
    if(ref.button.title!==label)ref.button.title=label;
    if(ref.button.getAttribute("aria-label")!==label)ref.button.setAttribute("aria-label",label);
    const titleText=String(item.title);
    if(ref.titleEl.textContent!==titleText)ref.titleEl.textContent=titleText;
    const descText=String(item.description||"Open control");
    if(ref.descEl.textContent!==descText)ref.descEl.textContent=descText;
  }
  function render(){
    if(!grid)return;
    const q=String(search?.value||"").trim().toLocaleLowerCase();
    const items=[...controls.values()].filter(x=>x.searchText.includes(q)).sort((a,b)=>a.title.localeCompare(b.title));
    if(!items.length){
      const empty=make("div","pc-empty pc-control-empty");
      empty.append(
        make("strong","",controls.size?"No controls match":"No controls available"),
        make("span","",controls.size?"Try another search.":"Controls appear here when the feature modules load.")
      );
      grid.replaceChildren(empty);
      return;
    }
    const wanted=new Set(items.map(item=>item.id));
    for(const [id,card] of [...cardEls]){
      if(!wanted.has(id))card.button.remove?.();
    }
    const nodes=[];
    for(const item of items){
      let card=cardEls.get(item.id);
      if(!card){card=createCard(item);cardEls.set(item.id,card);}
      updateCard(card,item);
      nodes.push(card.button);
    }
    const current=grid.children?[...grid.children]:[];
    let same=current.length===nodes.length;
    if(same){for(let i=0;i<nodes.length;i+=1){if(current[i]!==nodes[i]){same=false;break;}}}
    if(!same){for(const node of nodes)grid.appendChild(node);}
  }
  function close(){
    openToken+=1;
    requestedSection=null;
    const returning=!!(detailView&&!detailView.hidden);
    try{activeCleanup?.();}catch(e){console.error("[Puppet Client Control] Cleanup failed:",e);}
    activeCleanup=null;activeControl=null;
    if(detailBody)detailBody.replaceChildren();
    if(detailView)detailView.hidden=true;
    if(indexView)indexView.hidden=false;
    refreshPinButton();
    render();
    if(returning)search?.focus?.();
  }
  function buildContext(item){
    return Object.freeze({
      getSelectedParticipant:selected,getParticipants:()=>featureApi.getParticipants(),
      getInitialSection:()=>requestedSection,
      sendCommand:(command,payload,participantId)=>featureApi.sendCommand(command,payload,participantId),
      onResponse:fn=>featureApi.onResponse(fn),onSelectionChange:fn=>featureApi.onSelectionChange(fn),
      onParticipantStatus:fn=>featureApi.onParticipantStatus(fn),
      getSetting:(key,fallback,id)=>featureApi.getControlSetting?featureApi.getControlSetting(item.id,key,fallback,id):featureApi.getSetting(key,fallback,id),
      publishControlChange:(state,id)=>{
        const peerId=id!=null?id:(selected()?.id??lastSelectedId);
        if(peerId==null)return false;
        try{ROOT.PuppetClientMiniShared?.publish?.(item.id,String(peerId),"workspace",state);return true;}catch{return false;}
      },
      setSetting:(key,value,id)=>{
        const result=featureApi.setControlSetting?featureApi.setControlSetting(item.id,key,value,id):featureApi.setSetting(key,value,id);
        if(key==="state"||key==="confirmedState"){
          const peerId=id!=null?id:(selected()?.id??lastSelectedId);
          if(peerId!=null){try{ROOT.PuppetClientMiniShared?.publish?.(item.id,String(peerId),"workspace",value);}catch{}}
        }
        return result;
      },
      getControlStatus:(controlId,id)=>featureApi.getControlStatus?featureApi.getControlStatus(controlId||item.id,id):null,
      getControlState:(controlId,id)=>featureApi.getControlState?featureApi.getControlState(controlId||item.id,id):null,
      getLibrary:()=>{
        const own=featureApi.getLibrary(item.id);
        if(own&&Array.isArray(own.items)&&own.items.length)return own;
        // Compatibility: early 0.11 builds stored the Text Overlay library under
        // the Control feature key. Read it once and move it to the control's key.
        if(item.id!=="control"){
          const legacy=featureApi.getLibrary("control");
          if(legacy&&Array.isArray(legacy.items)&&legacy.items.length){
            try{featureApi.setLibrary(legacy,item.id);}catch{}
            return legacy;
          }
        }
        return own;
      },
      setLibrary:value=>featureApi.setLibrary(value,item.id),
      setStatus:message=>featureApi.setStatus(message)
    });
  }
  function mountInto(item,mountPoint){
    try{
      const result=item.mount(buildContext(item),mountPoint);
      if(typeof result==="function")activeCleanup=result;
      else if(result?.unmount)activeCleanup=()=>result.unmount();
    }catch(e){
      console.error("[Puppet Client Control] Open failed:",e);
      mountPoint.appendChild(make("p","pc-notice pc-notice--error pc-control-error","Could not open this control: "+(e.message||e)));
    }
  }
  function showOpenError(mountPoint,item,message,token){
    mountPoint.replaceChildren();
    const box=make("div","pc-empty pc-control-empty pc-control-open-error");
    box.append(make("strong","",item.title+" could not load"),make("span","",String(message||"The control module could not load.")));
    const retry=make("button","pc-button pc-button--compact pc-control-retry","Retry loading control");
    retry.type="button";
    retry.addEventListener("click",()=>{if(token===openToken)open(item.id);});
    box.appendChild(retry);
    mountPoint.appendChild(box);
  }
  function open(id,section){
    const item=controls.get(String(id));if(!item||!featureApi)return;
    close();
    requestedSection=typeof section==="string"?section:null;
    activeControl=item.id;
    indexView.hidden=true;detailView.hidden=false;
    detailTitle.textContent=item.title;detailDescription.textContent=item.description||"";
    if(detailDescription.hidden!==undefined)detailDescription.hidden=!item.description;
    refreshPinButton();
    backButton?.focus?.();
    const token=openToken;
    const mountPoint=make("div","pc-control-detail-body");detailBody.appendChild(mountPoint);
    if(typeof item.mount==="function"){mountInto(item,mountPoint);return;}
    const loading=make("div","pc-empty pc-control-empty pc-control-detail-loading");
    loading.append(make("strong","","Loading "+item.title+"…"),make("span","","Preparing this control."));
    mountPoint.appendChild(loading);
    const runtime=ROOT.PuppetClientRuntime;
    if(!runtime||typeof runtime.loadControl!=="function"){
      showOpenError(mountPoint,item,"The control loader is unavailable. Reload the page and try again.",token);
      return;
    }
    let pending;
    try{pending=runtime.loadControl(item.id);}
    catch(error){showOpenError(mountPoint,item,error?.message||error,token);return;}
    const tracked=Promise.resolve(pending);
    pendingLoads.set(item.id,tracked);
    tracked.then(()=>{
      if(pendingLoads.get(item.id)===tracked)pendingLoads.delete(item.id);
      if(token!==openToken||activeControl!==item.id||!detailView||detailView.hidden)return;
      const current=controls.get(item.id);
      if(!current||typeof current.mount!=="function"){
        showOpenError(mountPoint,current||item,"The control module did not register its workspace. Reload the page and try again.",token);
        return;
      }
      detailTitle.textContent=current.title;detailDescription.textContent=current.description||"";
      if(detailDescription.hidden!==undefined)detailDescription.hidden=!current.description;
      refreshPinButton();
      mountPoint.replaceChildren();
      mountInto(current,mountPoint);
    },error=>{
      if(pendingLoads.get(item.id)===tracked)pendingLoads.delete(item.id);
      if(token!==openToken||activeControl!==item.id||!detailView||detailView.hidden)return;
      showOpenError(mountPoint,item,error?.message||error||"The control module could not load.",token);
    });
  }

  function buildStyle(){
    const style=make("style");style.id=STYLE_ID;
    style.textContent = `
      .pc-control-workspace{height:100%;min-height:0;display:flex;flex-direction:column}
      .pc-control-index{flex:1;min-height:0;display:flex;flex-direction:column;gap:0;min-width:0}
      .pc-control-head,.pc-control-target-panel,.pc-control-search{flex:0 0 auto}
      .pc-control-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 4px 4px 0}
      .pc-control-heading{font-size:15px;font-weight:700;letter-spacing:-.015em;color:var(--pc-text);margin:0;line-height:1.2}
      .pc-control-intro{color:var(--pc-text-3);font-size:12px;line-height:1.4;margin:0}
      .pc-control-head{display:flex;align-items:baseline;gap:8px;min-width:0;margin:0 0 6px}
      .pc-control-head .pc-control-intro{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .pc-control-target-panel{padding:8px 10px!important;margin:0 0 6px!important;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name pill" "meta pill";align-items:center;column-gap:10px;row-gap:1px;min-width:0;background:var(--pc-sheen),radial-gradient(120% 170% at 0% 0%,rgba(var(--pc-accent-rgb),.19),transparent 62%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-md);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong),inset 0 -1px 0 rgba(var(--pc-accent-rgb),.12),var(--pc-shadow-card)}
      .pc-control-target-top{grid-area:pill;display:flex;align-items:center;gap:7px;margin:0;min-width:0}
      .pc-control-target-top .pc-kicker{display:none}
      .pc-control-target-name{grid-area:name;font-size:13px;font-weight:700;letter-spacing:-.012em;line-height:1.3;color:var(--pc-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .pc-control-target-meta{grid-area:meta;font-size:11.5px;line-height:1.4;color:var(--pc-text-2);margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .pc-control-search{width:100%;min-height:var(--pc-control-h);box-sizing:border-box;background:var(--pc-well-bg);color:var(--pc-text);border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);padding:0 11px;font:500 12.5px/1.3 var(--pc-font);outline:none;margin:0 0 6px;caret-color:var(--pc-accent-text);box-shadow:var(--pc-shadow-inset),inset 0 1px 0 rgba(var(--pc-soft-rgb),.03);transition:border-color var(--pc-ease),box-shadow var(--pc-ease),background-color var(--pc-ease)}
      .pc-control-search:hover{border-color:var(--pc-border-accent);box-shadow:var(--pc-shadow-inset),inset 0 1px 0 rgba(var(--pc-soft-rgb),.045)}
      .pc-control-search:focus{border-color:var(--pc-accent);background:var(--pc-well);box-shadow:var(--pc-ring),var(--pc-shadow-inset)}
      .pc-control-search::placeholder{color:var(--pc-text-3);opacity:.9}
      .pc-control-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .pc-control-card{position:relative;min-width:0;text-align:left;display:flex;flex-direction:column;gap:5px;padding:12px 14px 12px 15px;background:var(--pc-sheen),var(--pc-card-bg);color:var(--pc-text);border:1px solid var(--pc-border);border-radius:var(--pc-radius-md);cursor:pointer;font:inherit;box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.055),0 1px 2px rgba(var(--pc-ink-rgb),.34),0 10px 22px -16px rgba(var(--pc-ink-rgb),.8);transition:background var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease),transform var(--pc-ease)}
      .pc-control-card::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:3px;border-radius:0 3px 3px 0;background:linear-gradient(180deg,var(--pc-accent-text),var(--pc-accent));box-shadow:2px 0 10px -2px rgba(var(--pc-accent-rgb),.5);opacity:0;transition:opacity var(--pc-ease)}
      .pc-control-card:hover{background:var(--pc-sheen),radial-gradient(120% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 60%),linear-gradient(180deg,var(--pc-surface-3),var(--pc-surface-2));border-color:var(--pc-border-accent);box-shadow:var(--pc-shadow-raised);transform:translateY(-1px)}
      .pc-control-card:hover::before,.pc-control-card:focus-visible::before{opacity:1}
      .pc-control-card:active{background:var(--pc-surface-active);transform:none;box-shadow:inset 0 2px 4px rgba(var(--pc-ink-rgb),.45)}
      .pc-control-card:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring),var(--pc-shadow-card)}
      .pc-control-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
      .pc-control-card-title{font-size:13.5px;font-weight:600;letter-spacing:-.008em;color:var(--pc-text);line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .pc-control-card-arrow{flex:0 0 auto;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;border:1px solid var(--pc-border-soft);background:var(--pc-well);color:var(--pc-text-3);font-size:15px;line-height:1;opacity:.9;box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.04);transition:color var(--pc-ease),background var(--pc-ease),border-color var(--pc-ease),transform var(--pc-ease),opacity var(--pc-ease)}
      .pc-control-card:hover .pc-control-card-arrow,.pc-control-card:focus-visible .pc-control-card-arrow{opacity:1;color:var(--pc-accent-soft);background:linear-gradient(180deg,rgba(var(--pc-accent-rgb),.22),var(--pc-accent-tint-strong));border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.12),0 0 0 2px rgba(var(--pc-accent-rgb),.12);transform:translateX(2px)}
      .pc-control-card-description{font-size:12px;line-height:1.5;color:var(--pc-text-2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .pc-control-empty{grid-column:1/-1;padding:22px 16px;background:radial-gradient(120% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 60%),var(--pc-well-bg);border:1px solid var(--pc-border);border-radius:var(--pc-radius-md);box-shadow:var(--pc-shadow-inset)}
      .pc-control-retry{margin-top:4px;justify-self:start;min-height:28px}
      .pc-control-error{margin:0;border-left:3px solid var(--pc-danger)}
      .pc-control-detail{display:grid;gap:12px;min-width:0}
      .pc-control-detail-head{display:grid;gap:4px;min-width:0;padding-bottom:2px}
      .pc-control-back{justify-self:start;margin:0 0 2px -8px;min-height:28px;color:var(--pc-text-2)}
      .pc-control-back:hover:not(:disabled){color:var(--pc-text);background:rgba(var(--pc-soft-rgb),.07);border-color:var(--pc-border-soft);box-shadow:inset 0 1px 0 var(--pc-highlight)}
      .pc-control-detail-title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
      .pc-control-detail-title{font-size:21px;font-weight:700;letter-spacing:-.018em;color:var(--pc-text);margin:0;line-height:1.22;min-width:0}
      .pc-control-pin{flex:0 0 auto;gap:6px;min-height:28px;padding:0 10px;border-color:var(--pc-border-accent);color:var(--pc-accent-soft);background:radial-gradient(120% 160% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 62%),linear-gradient(180deg,rgba(var(--pc-accent-rgb),.18),var(--pc-surface-1));box-shadow:inset 0 1px 0 var(--pc-highlight)}
      .pc-control-pin:hover:not(:disabled){border-color:var(--pc-accent-text);color:var(--pc-accent-soft);background:radial-gradient(120% 160% at 0% 0%,rgba(var(--pc-accent-rgb),.22),transparent 62%),linear-gradient(180deg,rgba(var(--pc-accent-rgb),.26),var(--pc-surface-2));box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 3px 10px -4px rgba(var(--pc-accent-rgb),.5)}
      .pc-control-pin[aria-pressed="true"],.pc-control-pin[aria-pressed="true"]:hover:not(:disabled){border-color:var(--pc-accent-strong);color:var(--pc-accent-ink);text-shadow:0 1px 1px rgba(60,8,35,.35);background:linear-gradient(180deg,var(--pc-accent-grad-from),var(--pc-accent-grad-to));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.34),0 4px 12px -5px rgba(var(--pc-accent-rgb),.6)}
      .pc-control-pin[aria-pressed="true"]:hover:not(:disabled){background:linear-gradient(180deg,var(--pc-accent-grad-hover-from),var(--pc-accent-grad-hover-to))}
      .pc-control-pin:disabled{opacity:.65}
      .pc-control-detail-description{font-size:12px;line-height:1.5;color:var(--pc-text-2);margin:0;max-width:64ch}
      .pc-control-detail-inner{display:grid;gap:8px;min-width:0}
      .pc-control-detail-body{display:grid;gap:8px;min-width:0}
      @media(forced-colors:active){.pc-control-card:focus-visible,.pc-control-search:focus,.pc-control-retry:focus-visible{outline:2px solid Highlight;outline-offset:2px}}
      @media(max-width:560px){.pc-control-head{margin-bottom:5px}.pc-control-head{flex-wrap:wrap;row-gap:2px}.pc-control-target-panel{gap:2px 8px}.pc-control-target-name{font-size:13px}.pc-control-target-meta{font-size:11px}.pc-control-grid{gap:8px}.pc-control-card{padding:12px}}
      @media(max-width:420px){.pc-control-grid{grid-template-columns:1fr}.pc-control-card{padding:11px 12px 11px 14px}.pc-control-head .pc-control-intro{white-space:normal}}
      @media (prefers-reduced-motion:reduce){.pc-control-card,.pc-control-card::before,.pc-control-card-arrow,.pc-control-search,.pc-control-toggle,.pc-control-field input,.pc-control-field select{transition:none}}
    `;
    return style;
  }

  function mount(apiRef,workspace){
    featureApi=apiRef;
    const style=buildStyle();
    document.head.appendChild(style);
    indexView=make("section","pc-control-index");
    const head=make("div","pc-control-head");
    head.append(make("h1","pc-control-heading","Control"),make("p","pc-control-intro","Choose a control for the selected Puppet."));
    const targetPanel=make("section","pc-card pc-control-target-panel");
    const targetTop=make("div","pc-control-target-top");
    targetTop.append(make("span","pc-kicker","Current target"));
    targetPillEl=make("span","pc-pill pc-pill--muted","No target");
    targetPillEl.dataset.targetState="";
    targetTop.appendChild(targetPillEl);
    targetNameEl=make("div","pc-control-target-name","No Puppet selected");
    targetMetaEl=make("p","pc-control-target-meta","Select a Puppet on Dashboard or in Tethering.");
    targetMetaEl.setAttribute("aria-live","polite");
    targetPanel.append(targetNameEl,targetMetaEl,targetTop);
    search=make("input","pc-control-search");search.type="search";search.placeholder="Search controls…";search.setAttribute("aria-label","Search controls");search.addEventListener("input",render);search.addEventListener("keydown",event=>{if(event&&event.key==="Escape"&&search.value){search.value="";render();}});
    grid=make("div","pc-control-grid");
    gridScroll=make("div","pc-control-scroll");
    gridScroll.appendChild(grid);
    indexView.append(head,targetPanel,search,gridScroll);
    workspace.classList?.add?.("pc-control-workspace");
    detailView=make("section","pc-control-detail");detailView.hidden=true;
    const detailHead=make("div","pc-control-detail-head");
    backButton=make("button","pc-button pc-button--ghost pc-button--compact pc-control-back","← All controls");
    backButton.type="button";backButton.title="Back to all controls";backButton.addEventListener("click",close);
    detailTitle=make("h1","pc-control-detail-title");
    detailDescription=make("p","pc-control-detail-description");
    pinButton=make("button","pc-button pc-button--ghost pc-button--compact pc-control-pin","Pin quick controls");
    pinButton.type="button";pinButton.hidden=true;pinButton.setAttribute("aria-pressed","false");
    pinButton.addEventListener("click",()=>{
      if(!activeControl)return;
      const manager=ROOT.PuppetClientMiniControls;
      if(!manager||typeof manager.pin!=="function")return;
      try{manager.pin(activeControl);}catch(e){console.error("[Puppet Client Control] Pin failed:",e);}
      refreshPinButton();
    });
    detailTitleRow=make("div","pc-control-detail-title-row");
    detailTitleRow.append(detailTitle,pinButton);
    detailHead.append(backButton,detailTitleRow,detailDescription);
    detailBody=make("div","pc-control-detail-inner");
    detailView.append(detailHead,detailBody);workspace.append(indexView,detailView);
    gridPreloadHandler=event=>{const id=cardIdFromEvent(event);if(id)preloadControl(id);};
    gridFocusHandler=gridPreloadHandler;
    grid.addEventListener("mouseover",gridPreloadHandler);
    grid.addEventListener("focusin",gridFocusHandler);
    lastSelectedId=null;
    updateTarget();render();
    try{offMiniPins=ROOT.PuppetClientMiniControls?.subscribe?.(()=>refreshPinButton())||null;}catch(e){offMiniPins=null;}
    const off=apiRef.onSelectionChange(updateTarget);
    const offStatus=apiRef.onParticipantStatus?.(updateTarget);
    return()=>{
      openToken+=1;
      close();off?.();offStatus?.();
      try{offMiniPins?.();}catch{}
      offMiniPins=null;
      if(grid){grid.removeEventListener?.("mouseover",gridPreloadHandler);grid.removeEventListener?.("focusin",gridFocusHandler);}
      style.remove();workspace.classList?.remove?.("pc-control-workspace");
      cardEls.clear();pendingLoads.clear();
      featureApi=null;lastSelectedId=null;requestedSection=null;gridPreloadHandler=gridFocusHandler=null;
      indexView=detailView=grid=gridScroll=search=detailBody=detailTitle=detailTitleRow=detailDescription=targetNameEl=targetMetaEl=targetPillEl=backButton=pinButton=null;
    };
  }
  function registerMiniFor(id,title,description,mini){
    if(!mini||typeof mini!=="object")return;
    const manager=ROOT.PuppetClientMiniControls;
    if(!manager||typeof manager.registerMini!=="function")return;
    try{manager.registerMini(id,{title,description,mini,bundleId:id});}
    catch(e){console.warn("[Puppet Client Control] Mini registration failed:",e);}
  }
  function registerControl(def){
    if(!def||typeof def.id!=="string"||!/^[a-z0-9][a-z0-9._-]*$/i.test(def.id))throw new TypeError("Control requires a valid id.");
    if(typeof def.mount!=="function")throw new TypeError("Control requires mount(context, workspace).");
    const existing=controls.get(def.id);
    if(existing){
      if(typeof existing.mount==="function")throw new Error("Duplicate control: "+def.id);
      const title=def.title!==undefined?String(def.title):existing.title;
      const description=def.description!==undefined?String(def.description):existing.description;
      const keywords=def.keywords!==undefined?normaliseKeywords(def.keywords):existing.keywords;
      const mini=def.mini&&typeof def.mini==="object"?def.mini:existing.mini;
      controls.set(def.id,{
        id:def.id,title,description,keywords,mini,mount:def.mount,
        searchText:[title,description,...keywords].join(" ").toLocaleLowerCase()
      });
      registerMiniFor(def.id,title,description,mini);
      refreshPinButton();
      render();
      return()=>unregisterControl(def.id);
    }
    const entry=entryFor(def);
    controls.set(def.id,entry);
    registerMiniFor(entry.id,entry.title,entry.description,entry.mini);
    refreshPinButton();
    render();
    return()=>unregisterControl(def.id);
  }
  function unregisterControl(id){
    id=String(id);
    if(!controls.has(id))return false;
    if(activeControl===id)close();
    const card=cardEls.get(id);
    if(card){card.button.remove?.();cardEls.delete(id);}
    controls.delete(id);
    render();
    return true;
  }
  function stop(){
    try{offMiniPins?.();}catch{}
    offMiniPins=null;
    close();unregisterFeature?.();unregisterFeature=null;
    controls.clear();cardEls.clear();pendingLoads.clear();
    document.getElementById(STYLE_ID)?.remove();
    if(ROOT.PuppetClientControlPanel===api)delete ROOT.PuppetClientControlPanel;
  }
  if(!puppeteer||typeof puppeteer.registerFeature!=="function"){console.error("[Puppet Client Control] Puppeteer core unavailable.");return;}
  api=Object.freeze({registerControl,unregisterControl,open,getMiniDefinition:id=>controls.get(String(id))?.mini||null,getControls:()=>[...controls.values()].map(({mount,searchText,mini,...x})=>({...x,keywords:[...x.keywords]})),stop});
  ROOT.PuppetClientControlPanel=api;
  unregisterFeature=puppeteer.registerFeature({id:"control",title:"Control",mount});
  console.info("[Puppet Client Control] Workspace ready.");
})();
