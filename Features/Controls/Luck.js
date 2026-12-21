/* Puppet Client Luck control: browser interface-side settings and command sender. */
(() => {
  "use strict";
  const ROOT=window;
  if(!ROOT.PuppetClientControlPanel){console.error("[Puppet Client Luck] Control panel is not loaded.");return;}
  ROOT.PuppetClientControlPanel.registerControl({
    id:"luck",title:"Luck",description:"Adjust the selected Puppet's dice-roll weighting.",
    keywords:["dice","rolls","random","probability","boost","penalty"],
    mount(context,workspace){
      let enabled=false,luck=0,selectedId=null;
      const make=(tag,cls,value)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=String(value);return n;};
      const style=make("style");
      style.textContent=`
        .pc-luck{display:grid;gap:12px;min-width:0}
        .pc-luck-card{gap:12px}
        .pc-luck-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0}
        .pc-luck-heading{display:grid;gap:3px;min-width:0}
        .pc-luck-enable{display:inline-flex;align-items:center;gap:8px;flex:0 0 auto;min-height:28px;padding:3px 7px;margin:-3px -7px;border-radius:var(--pc-radius-sm);font-size:12px;font-weight:600;color:var(--pc-text-2);cursor:pointer;white-space:nowrap;transition:background var(--pc-ease),color var(--pc-ease),box-shadow var(--pc-ease)}
        .pc-luck-enable:hover{color:var(--pc-text);background:rgba(var(--pc-soft-rgb),.05)}
        .pc-luck-enable:has(input:focus-visible){box-shadow:var(--pc-ring);background:rgba(var(--pc-soft-rgb),.05)}
        #pc-puppeteer .pc-luck-enable:has(input:focus-visible) .pc-toggle:focus-visible{box-shadow:none}
        .pc-luck-enable.pc-luck-disabled{color:var(--pc-text-disabled);cursor:not-allowed}
        .pc-luck-enable.pc-luck-disabled:hover{color:var(--pc-text-disabled);background:transparent}
        .pc-luck .pc-luck-field{gap:6px}
        .pc-luck-field-top{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
        .pc-luck-label{font-size:12px;font-weight:600;color:var(--pc-text-2)}
        .pc-luck-value{font-size:13px;font-weight:600;color:var(--pc-text-2);font-variant-numeric:tabular-nums}
        #pc-puppeteer .pc-luck .pc-luck-input{max-width:180px;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
        #pc-puppeteer .pc-luck .pc-luck-input:disabled{opacity:1;color:var(--pc-text-disabled);-webkit-text-fill-color:var(--pc-text-disabled);background:var(--pc-surface-1);border-color:var(--pc-border);cursor:not-allowed}
        .pc-luck .pc-control-scale{font-size:11.5px;gap:8px;color:var(--pc-text-3)}
        .pc-luck-note{margin:0;font-size:11.5px;line-height:1.5;color:var(--pc-text-3);max-width:62ch}
        .pc-luck-readout{display:grid;gap:4px;padding:12px 14px;border:1px solid var(--pc-border);border-left:3px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-well),var(--pc-surface-1));box-shadow:inset 0 1px 0 var(--pc-highlight);min-width:0}
        .pc-luck-readout-top{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
        .pc-luck-readout-label{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--pc-text-3)}
        .pc-luck-multiplier-value{font-size:27px;font-weight:700;line-height:1.05;letter-spacing:-.01em;color:var(--pc-accent-soft);font-variant-numeric:tabular-nums}
        .pc-luck-readout-note{font-size:11.5px;line-height:1.45;color:var(--pc-text-2)}
        .pc-luck .pc-control-state{margin:0;min-height:18px;font-size:12px;line-height:1.5}
        @media(max-width:420px){.pc-luck-head{flex-wrap:wrap}#pc-puppeteer .pc-luck .pc-luck-input{max-width:none}}
      `;

      const shell=make("div","pc-feature pc-luck");
      const target=make("div","pc-control-target","No Puppet selected.");

      const card=make("section","pc-feature-card pc-luck-card");
      const head=make("div","pc-luck-head");
      const heading=make("div","pc-luck-heading");
      heading.append(make("h2","pc-feature-title","Dice weighting"));
      const toggle=make("input","pc-toggle");
      toggle.type="checkbox";
      toggle.setAttribute("aria-label","Enable luck control");
      const enableLabel=make("label","pc-luck-enable");
      enableLabel.append(make("span","","Enabled"),toggle);
      head.append(heading,enableLabel);

      const valueField=make("div","pc-control-field pc-luck-field");
      const fieldTop=make("div","pc-luck-field-top");
      const valueLabel=make("span","pc-control-value pc-luck-value","0");
      fieldTop.append(make("span","pc-luck-label","Luck value"),valueLabel);
      const number=make("input","pc-input pc-luck-input");
      number.type="number";number.min="-99";number.max="10000";number.step="1";number.value="0";
      number.setAttribute("aria-label","Luck value");
      const scale=make("div","pc-control-scale");
      scale.append(make("span","","-99"),make("span","","0 = Fair"),make("span","","+10,000"));
      valueField.append(
        fieldTop,number,scale,
        make("p","pc-control-note pc-luck-note","Positive values favor higher rolls; negative values favor lower rolls. Zero keeps rolls fair.")
      );

      const multiplier=make("div","pc-luck-readout");
      const multiplierTop=make("div","pc-luck-readout-top");
      const multiplierValue=make("span","pc-control-value pc-luck-multiplier-value","1.00×");
      multiplierTop.append(make("span","pc-luck-readout-label","Effective luck"),multiplierValue);
      const multiplierNote=make("div","pc-luck-readout-note","Fair dice rolls");
      multiplier.append(multiplierTop,multiplierNote);

      card.append(head,valueField,multiplier);
      const status=make("p","pc-feature-status pc-control-state","");
      status.setAttribute("aria-live","polite");
      shell.append(target,card,status);
      workspace.append(style,shell);

      function update(){
        toggle.checked=enabled;number.value=String(luck);valueLabel.textContent=luck>0?"+"+luck:String(luck);
        const m=1+luck/100;
        multiplierValue.textContent=m.toFixed(2)+"×";
        multiplierNote.textContent=luck===0?"Fair dice rolls":(m>=1?"Best of "+m.toFixed(2)+" dice":"Worst of "+(1/m).toFixed(1)+" dice");
        const peer=context.getSelectedParticipant();
        target.textContent=peer?"Controlling: "+(peer.label||peer.id)+" · ID "+peer.id:"No Puppet selected.";
        const disabled=!peer||!peer.bonded;
        toggle.disabled=number.disabled=disabled;
        enableLabel.classList.toggle("pc-luck-disabled",disabled);
      }
      function normaliseState(value){
        if(!value||typeof value!=="object")return {enabled:false,luck:0};
        const raw=Number(value.luck);
        return {enabled:value.enabled===true,luck:Number.isFinite(raw)?Math.max(-99,Math.min(10000,Math.trunc(raw))):0};
      }
      function sendState(peer,save=true){
        if(!peer||!peer.bonded){status.textContent="Select a verified Puppet tether on Dashboard first.";return;}
        const payload={enabled,luck};
        if(save)context.setSetting("state",payload,peer.id);
        status.textContent="Sending luck settings…";
        try{context.sendCommand("luck.set",payload,peer.id);}
        catch(error){status.textContent="Could not send: "+(error.message||error);}
      }
      function persistedStatus(peer){
        const info=context.getControlStatus?.("luck",peer.id);
        if(!info||info.status==="none")return "No saved luck settings yet.";
        if(info.status==="pending")return "Saved locally — pending delivery to the Puppet.";
        if(info.status==="failed")return "Last Luck change failed: "+(info.error||"not applied")+".";
        return info.label+" · revision "+info.revision+".";
      }
      function loadFor(peer,applySaved){
        selectedId=peer?.id||null;
        const saved=peer?context.getSetting("state",null,peer.id):null;
        const state=normaliseState(saved);
        enabled=state.enabled;luck=state.luck;update();
        if(!peer)status.textContent="Choose a Puppet to control.";
        else if(!peer.bonded)status.textContent="The Puppet tether is not verified. Settings will apply when it reconnects.";
        else status.textContent=persistedStatus(peer);
      }
      toggle.addEventListener("change",()=>{
        enabled=toggle.checked;update();sendState(context.getSelectedParticipant());
      });
      number.addEventListener("change",()=>{
        const parsed=Number(number.value);
        luck=number.value.trim()===""?0:Math.max(-99,Math.min(10000,Number.isFinite(parsed)?Math.trunc(parsed):0));
        update();sendState(context.getSelectedParticipant());
      });
      const offSelection=context.onSelectionChange(peer=>loadFor(peer,true));
      const offResponse=context.onResponse(message=>{
        if(message.command!=="luck.set"||String(message.from)!==String(selectedId))return;
        if(message.status==="ok"){
          status.textContent="Luck settings saved and confirmed on Puppet.";
        }else if(["queued","pending","timeout"].includes(message.status)){
          status.textContent="Saved locally — pending delivery. Waiting for Puppet confirmation; delivery retries automatically.";
        }else{
          status.textContent="Puppet could not apply settings: "+(message.error?.message||message.status||"unknown error");
        }
      });
      loadFor(context.getSelectedParticipant(),true);
      return()=>{offSelection?.();offResponse?.();style.remove();};
    }
  });
  console.info("[Puppet Client Luck] browser interface control registered.");
})();
