import { uploadFilesWithProgress } from "https://esm.sh/@huggingface/hub";
"use strict";
const $=id=>document.getElementById(id);
const fileInput=$("audio-file"),canvas=$("waveform"),ctx=canvas.getContext("2d"),player=$("player");
let file=null,audio=null,objectUrl=null,selection=null,dragStart=null,muted=[],parts=[],busy=false;
const fmt=t=>{const m=Math.floor(t/60),s=(t%60).toFixed(2).padStart(5,"0");return m+":"+s};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function status(t){$("editor-status").textContent=t}
function resizeCanvas(){const r=canvas.getBoundingClientRect(),d=window.devicePixelRatio||1;canvas.width=Math.max(1,Math.floor(r.width*d));canvas.height=Math.max(1,Math.floor(r.height*d));drawWave()}
function xTime(x){return clamp(x/canvas.getBoundingClientRect().width,0,1)*audio.duration}
function drawWave(){
 const w=canvas.width,h=canvas.height;if(!w||!h)return;ctx.clearRect(0,0,w,h);ctx.fillStyle="#0a0f16";ctx.fillRect(0,0,w,h);
 if(!audio){ctx.fillStyle="#758091";ctx.font="12px system-ui";ctx.textAlign="center";ctx.fillText("Load audio to see its waveform",w/2,h/2);return}
 const data=audio.getChannelData(0),step=Math.max(1,Math.floor(data.length/(w/2))),mid=h/2;
 ctx.strokeStyle="#b7f36b";ctx.globalAlpha=.8;ctx.lineWidth=1;
 for(let x=0;x<w;x+=2){const i=Math.floor(x/2)*step;let peak=0;for(let j=0;j<step&&i+j<data.length;j++)peak=Math.max(peak,Math.abs(data[i+j]));const amp=Math.max(1,peak*(h*.42));ctx.beginPath();ctx.moveTo(x,mid-amp);ctx.lineTo(x,mid+amp);ctx.stroke()}
 ctx.globalAlpha=1;
 for(const r of muted){ctx.fillStyle="#ff657455";ctx.fillRect(r.start/audio.duration*w,0,(r.end-r.start)/audio.duration*w,h)}
 for(const r of parts){ctx.fillStyle="#65a7ff22";ctx.fillRect(r.start/audio.duration*w,0,(r.end-r.start)/audio.duration*w,h)}
 if(selection){ctx.fillStyle="#d5ff9b35";ctx.fillRect(selection.start/audio.duration*w,0,(selection.end-selection.start)/audio.duration*w,h);ctx.strokeStyle="#d5ff9b";ctx.lineWidth=2;ctx.strokeRect(selection.start/audio.duration*w,1,(selection.end-selection.start)/audio.duration*w,h-2)}
}
function updateSelection(){const has=!!selection;$("selection-time").textContent=has?fmt(selection.start)+" → "+fmt(selection.end)+" ("+fmt(selection.end-selection.start)+")":"No selection";$("mute-selection").disabled=!has;$("add-part").disabled=!has;$("clear-selection").disabled=!has;drawWave()}
function drawRanges(){
 $("mute-count").textContent=muted.length;$("part-count").textContent=parts.length;
 const render=(id,arr,kind)=>{const box=$(id);box.replaceChildren();if(!arr.length){const p=document.createElement("p");p.className="empty-state";p.textContent=kind==="mute"?"No muted regions yet.":"Select a region and add it here.";box.append(p);return}
 arr.forEach((r,i)=>{const row=document.createElement("div");row.className="range-item";const label=document.createElement("span");label.textContent=(kind==="mute"?"Mute ":"Part "+(i+1)+" · ")+fmt(r.start)+" – "+fmt(r.end);const del=document.createElement("button");del.type="button";del.textContent="×";del.title="Remove";del.addEventListener("click",()=>{arr.splice(i,1);drawRanges();drawWave()});row.append(label,del);box.append(row)})};
 render("mute-list",muted,"mute");render("part-list",parts,"part")
}
function reset(){if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;file=null;audio=null;selection=null;muted=[];parts=[];fileInput.value="";player.removeAttribute("src");player.load();$("file-summary").classList.add("hidden");$("export-edited").disabled=true;$("export-parts").disabled=true;$("upload-hf").disabled=true;drawRanges();updateSelection();status("Choose an audio file to begin.")}
async function load(f){if(!f)return;status("Decoding "+f.name+"…");try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error("Web Audio is unavailable in this browser.");const ac=new AC();audio=await ac.decodeAudioData(await f.arrayBuffer());await ac.close();file=f;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=URL.createObjectURL(f);player.src=objectUrl;$("file-name").textContent=f.name;$("file-meta").textContent=(f.size/1048576).toFixed(2)+" MB · "+fmt(audio.duration)+" · "+audio.sampleRate+" Hz · "+audio.numberOfChannels+" ch";$("file-summary").classList.remove("hidden");muted=[];parts=[];selection=null;drawRanges();resizeCanvas();updateSelection();$("export-edited").disabled=false;$("upload-hf").disabled=false;status("Ready. Drag on the waveform to select a range.")}catch(e){reset();status("Could not decode audio: "+(e.message||e))}}
canvas.addEventListener("pointerdown",e=>{if(!audio)return;canvas.setPointerCapture(e.pointerId);const r=canvas.getBoundingClientRect();dragStart=xTime(e.clientX-r.left);selection={start:dragStart,end:dragStart};updateSelection()});
canvas.addEventListener("pointermove",e=>{if(dragStart===null||!audio)return;const r=canvas.getBoundingClientRect(),t=xTime(e.clientX-r.left);selection={start:Math.min(dragStart,t),end:Math.max(dragStart,t)};updateSelection()});
function finishDrag(){if(dragStart===null)return;dragStart=null;if(selection&&selection.end-selection.start<.04){selection=null}updateSelection()}
canvas.addEventListener("pointerup",finishDrag);canvas.addEventListener("pointercancel",finishDrag);
$("mute-selection").addEventListener("click",()=>{if(!selection)return;muted.push({...selection});muted.sort((a,b)=>a.start-b.start);selection=null;drawRanges();updateSelection();status("Muted region added. It will be silent in exported files.")});
$("add-part").addEventListener("click",()=>{if(!selection)return;parts.push({...selection});parts.sort((a,b)=>a.start-b.start);selection=null;drawRanges();updateSelection();$("export-parts").disabled=false;status("Split part added. Add more regions if needed.")});
$("clear-selection").addEventListener("click",()=>{selection=null;updateSelection()});
$("clear-file").addEventListener("click",reset);
fileInput.addEventListener("change",()=>load(fileInput.files?.[0]));
const drop=$("drop-zone");drop.addEventListener("click",e=>{if(e.target!==fileInput)fileInput.click()});drop.addEventListener("dragover",e=>{e.preventDefault();drop.classList.add("dragover")});drop.addEventListener("dragleave",()=>drop.classList.remove("dragover"));drop.addEventListener("drop",e=>{e.preventDefault();drop.classList.remove("dragover");load(e.dataTransfer.files?.[0])});
window.addEventListener("resize",resizeCanvas);
function wavBlob(start,end){const rate=audio.sampleRate,from=Math.max(0,Math.floor(start*rate)),to=Math.min(audio.length,Math.floor(end*rate)),length=to-from,ch=audio.numberOfChannels;if(length<=0)throw Error("Selected region is empty.");const bytes=new ArrayBuffer(44+length*ch*2),v=new DataView(bytes),write=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};write(0,"RIFF");v.setUint32(4,36+length*ch*2,true);write(8,"WAVE");write(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);v.setUint32(24,rate,true);v.setUint32(28,rate*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);write(36,"data");v.setUint32(40,length*ch*2,true);
 const sources=Array.from({length:ch},(_,c)=>audio.getChannelData(c));let o=44;for(let i=0;i<length;i++){const t=(from+i)/rate;let silence=false;for(const m of muted){if(t>=m.start&&t<m.end){silence=true;break}}for(let c=0;c<ch;c++){let s=silence?0:sources[c][from+i];s=clamp(s,-1,1);v.setInt16(o,s<0?s*32768:s*32767,true);o+=2}}
 return new Blob([bytes],{type:"audio/wav"})}
function outputs(){if(!audio||!file)throw Error("Load an audio file first.");const base=(file.name.replace(/\.[^.]+$/,"")||"audio").replace(/[^\w.-]+/g,"_"),list=[{name:base+"_edited.wav",blob:wavBlob(0,audio.duration)}];parts.forEach((p,i)=>list.push({name:base+"_part_"+String(i+1).padStart(2,"0")+".wav",blob:wavBlob(p.start,p.end)}));return list}
function download(item){const u=URL.createObjectURL(item.blob),a=document.createElement("a");a.href=u;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
$("export-edited").addEventListener("click",()=>{try{download(outputs()[0]);status("Edited WAV exported.")}catch(e){status(e.message)}});
$("export-parts").addEventListener("click",()=>{try{const all=outputs().slice(1);if(!all.length)throw Error("Add at least one split part first.");all.forEach((x,i)=>setTimeout(()=>download(x),i*350));status(all.length+" split WAV file(s) exported.")}catch(e){status(e.message)}});
$("upload-hf").addEventListener("click",async()=>{
 if(busy)return;const token=$("hf-token").value.trim(),repoName=$("hf-repo").value.trim(),type=$("hf-type").value,folder=$("hf-folder").value.trim().replace(/^\/+|\/+$/g,""),wantFull=$("upload-full").checked,wantParts=$("upload-parts").checked;
 if(!token||!repoName){status("Enter your Hugging Face token and repository ID.");return}if(!/^[^/\s]+\/[^/\s]+$/.test(repoName)){status("Repository ID must look like username/repository-name.");return}if(!wantFull&&!wantParts){status("Choose at least one export type.");return}if(wantParts&&!parts.length){status("No split parts have been added.");return}
 busy=true;const btn=$("upload-hf");btn.disabled=true;$("upload-progress").classList.remove("hidden");$("upload-fill").style.width="0%";
 try{
  const all=outputs(),selected=[];if(wantFull)selected.push(all[0]);if(wantParts)selected.push(...all.slice(1));const prefix=folder?folder+"/":"";
  const files=selected.map(x=>({path:prefix+x.name,content:x.blob}));
  const repo={type,name:repoName};let finalResult;
  for await (const ev of await uploadFilesWithProgress({repo,accessToken:token,files,commitTitle:"Upload edited audio parts",useWebWorkers:false})){
   const total=ev.total||0,loaded=ev.loaded||0,pct=total?Math.round(loaded/total*100):0;$("upload-fill").style.width=clamp(pct,0,99)+"%";$("upload-detail").textContent=ev.message||ev.type||"Uploading to Hugging Face…";
   if(ev.type==="done")finalResult=ev;
  }
  $("upload-fill").style.width="100%";$("upload-detail").textContent="Upload complete.";status("Uploaded "+selected.length+" file(s) to Hugging Face: "+repoName);
 }catch(e){$("upload-detail").textContent="Upload failed: "+(e.message||e);status("Hugging Face upload failed. Check token permissions, repository ID, and connection.")}
 finally{busy=false;btn.disabled=false}
});
drawWave();drawRanges();updateSelection();
