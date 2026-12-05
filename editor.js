"use strict";
const $=id=>document.getElementById(id);
const fileInput=$("audio-file"),canvas=$("waveform"),ctx=canvas.getContext("2d"),player=$("player");
let file=null,audio=null,objectUrl=null,previewUrl=null,selection=null,dragStart=null,dragX=null,muted=[],splitPoints=[],busy=false,transcriber=null,asrBusy=false,transcripts=new Map(),wholeTranscript="",youtubeTranscript="";
const SAVED_AUDIO_DB="stemlab-editor-files",SAVED_AUDIO_KEY="last-audio";
function audioDb(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(SAVED_AUDIO_DB,1);
  request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains("files"))request.result.createObjectStore("files")};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error||new Error("Could not open browser file storage"));
 });
}
async function saveLastAudio(f){
 const db=await audioDb();
 try{
  await new Promise((resolve,reject)=>{
   const tx=db.transaction("files","readwrite");
   tx.objectStore("files").put(f,SAVED_AUDIO_KEY);
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Save was cancelled"));
  });
 }finally{db.close()}
}
async function getLastAudio(){
 const db=await audioDb();
 try{
  return await new Promise((resolve,reject)=>{
   const request=db.transaction("files","readonly").objectStore("files").get(SAVED_AUDIO_KEY);
   request.onsuccess=()=>resolve(request.result||null);
   request.onerror=()=>reject(request.error);
  });
 }finally{db.close()}
}
async function forgetLastAudio(){
 const db=await audioDb();
 try{
  await new Promise((resolve,reject)=>{
   const tx=db.transaction("files","readwrite");
   tx.objectStore("files").delete(SAVED_AUDIO_KEY);
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Delete was cancelled"));
  });
 }finally{db.close()}
}
async function restoreLastAudio(){
 try{
  const saved=await getLastAudio();
  if(saved instanceof Blob){
   status("Restoring your last audio file…");
   await load(saved,false);
   status("Restored your last audio file from this browser.");
  }
 }catch(e){status("Could not restore saved audio: "+(e?.message||e))}
}
const fmt=t=>{const m=Math.floor(t/60),s=(t%60).toFixed(2).padStart(5,"0");return m+":"+s};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function status(t){$("editor-status").textContent=t}
function asrStatus(t){$("asr-status").textContent=t}
function partRanges(){const cuts=[0,...splitPoints,audio.duration];return cuts.slice(0,-1).map((start,i)=>({start,end:cuts[i+1],key:start.toFixed(3)+"-"+cuts[i+1].toFixed(3)}))}
function playPart(start,end){
 if(!audio||!objectUrl)return;
 if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null}
 player.pause();
 try{const blob=wavBlob(start,end);previewUrl=URL.createObjectURL(blob);player.src=previewUrl;player.currentTime=0;player.play().catch(e=>status("Could not play preview: "+e.message));player.onended=()=>{if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;player.onended=null;player.src=objectUrl;player.load()};status("Playing part "+fmt(start)+" to "+fmt(end)+".")}
 catch(e){status("Preview failed: "+e.message)}
}
function renderTranscripts(){
 const box=$("transcript-list");box.replaceChildren();
 const ranges=audio?partRanges():[];
 $("full-transcript").textContent=wholeTranscript||"Not transcribed yet.";
 $("transcribe-full").disabled=!audio||asrBusy;
 if(!ranges.length){const p=document.createElement("p");p.className="empty-state";p.textContent="Add cut points to create parts for transcription.";box.append(p)}
 for(const r of ranges){const item=document.createElement("div");item.className="transcript-item";const head=document.createElement("strong");head.textContent=fmt(r.start)+" – "+fmt(r.end);const body=document.createElement("p");body.textContent=transcripts.get(r.key)||"Not transcribed yet.";item.append(head,body);box.append(item)}
 $("export-transcripts").disabled=!transcripts.size&&!wholeTranscript&&!youtubeTranscript;
 $("transcribe-all").disabled=!audio||!splitPoints.length||asrBusy;
}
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
 for(const t of splitPoints){const x=t/audio.duration*w;ctx.strokeStyle="#65a7ff";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();ctx.fillStyle="#65a7ff";ctx.beginPath();ctx.arc(x,7,4,0,Math.PI*2);ctx.fill()}
 if(selection){ctx.fillStyle="#d5ff9b35";ctx.fillRect(selection.start/audio.duration*w,0,(selection.end-selection.start)/audio.duration*w,h);ctx.strokeStyle="#d5ff9b";ctx.lineWidth=2;ctx.strokeRect(selection.start/audio.duration*w,1,(selection.end-selection.start)/audio.duration*w,h-2)}
}
function updateSelection(){const has=!!selection;$("selection-time").textContent=has?fmt(selection.start)+" → "+fmt(selection.end)+" ("+fmt(selection.end-selection.start)+")":"No selection";$("mute-selection").disabled=!has;$("add-part").disabled=!has;$("clear-selection").disabled=!has;drawWave()}
function drawRanges(){
 $("mute-count").textContent=muted.length;$("part-count").textContent=splitPoints.length;
 const render=(id,arr,kind)=>{const box=$(id);box.replaceChildren();if(!arr.length){const p=document.createElement("p");p.className="empty-state";p.textContent=kind==="mute"?"No muted regions yet.":"Click the waveform to add a cut point.";box.append(p);return}
 arr.forEach((r,i)=>{const row=document.createElement("div");row.className="range-item";const label=document.createElement("span");label.textContent=kind==="mute"?"Mute "+fmt(r.start)+" – "+fmt(r.end):"Cut "+(i+1)+" at "+fmt(r);if(kind==="cut"){const listen=document.createElement("button");listen.type="button";listen.textContent="▶ Listen";listen.title="Listen to this split part";listen.addEventListener("click",()=>{const ranges=partRanges();const part=ranges[i];if(part)playPart(part.start,part.end)});row.append(label,listen)}else row.append(label);const del=document.createElement("button");del.type="button";del.textContent="×";del.title="Remove";del.addEventListener("click",()=>{arr.splice(i,1);drawRanges();drawWave();if(kind==="cut")$("export-parts").disabled=!splitPoints.length});row.append(del);box.append(row)})};
 render("mute-list",muted,"mute");render("part-list",splitPoints,"cut");renderTranscripts()
}
function reset(){forgetLastAudio().catch(e=>console.warn("Saved audio cleanup failed:",e));if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;transcripts.clear();wholeTranscript="";youtubeTranscript="";$("youtube-transcript").textContent="No captions loaded yet.";$("youtube-caption-status").textContent="No YouTube video checked yet.";file=null;audio=null;selection=null;muted=[];splitPoints=[];fileInput.value="";player.removeAttribute("src");player.load();$("file-summary").classList.add("hidden");$("export-edited").disabled=true;$("export-parts").disabled=true;$("upload-hf").disabled=true;$("mute-manual").disabled=true;drawRanges();updateSelection();status("Choose an audio file to begin.")}
async function load(f,save=true){if(!f)return;status("Decoding "+f.name+"…");try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error("Web Audio is unavailable in this browser.");const ac=new AC();audio=await ac.decodeAudioData(await f.arrayBuffer());await ac.close();file=f;if(save){try{await saveLastAudio(f)}catch(e){console.warn("Could not save audio in browser storage:",e)}}if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=URL.createObjectURL(f);player.src=objectUrl;$("file-name").textContent=f.name;$("file-meta").textContent=(f.size/1048576).toFixed(2)+" MB · "+fmt(audio.duration)+" · "+audio.sampleRate+" Hz · "+audio.numberOfChannels+" ch";$("file-summary").classList.remove("hidden");muted=[];splitPoints=[];selection=null;transcripts.clear();wholeTranscript="";youtubeTranscript="";$("youtube-transcript").textContent="No captions loaded yet.";$("youtube-caption-status").textContent="No YouTube video checked yet.";$("export-parts").disabled=true;drawRanges();resizeCanvas();updateSelection();$("export-edited").disabled=false;$("upload-hf").disabled=false;$("mute-manual").disabled=false;status("Ready. Drag on the waveform to select a range.")}catch(e){reset();status("Could not decode audio: "+(e.message||e))}}
canvas.addEventListener("pointerdown",e=>{if(!audio)return;canvas.setPointerCapture(e.pointerId);const r=canvas.getBoundingClientRect();dragStart=xTime(e.clientX-r.left);dragX=e.clientX;selection={start:dragStart,end:dragStart};updateSelection()});
canvas.addEventListener("pointermove",e=>{if(dragStart===null||!audio)return;const r=canvas.getBoundingClientRect(),t=xTime(e.clientX-r.left);selection={start:Math.min(dragStart,t),end:Math.max(dragStart,t)};updateSelection()});
function finishDrag(e){if(dragStart===null)return;const wasClick=Math.abs((e?.clientX??dragX)-dragX)<6,point=dragStart;dragStart=null;dragX=null;if(wasClick&&audio){selection=null;const minGap=.05;if(point>minGap&&point<audio.duration-minGap&&!splitPoints.some(t=>Math.abs(t-point)<minGap)){splitPoints.push(point);splitPoints.sort((a,b)=>a-b);$("export-parts").disabled=false;status("Cut point added at "+fmt(point)+". Click again to add more.")}else status("A cut point already exists there or the point is too close to an edge.");drawRanges()}else if(selection&&selection.end-selection.start<.04){selection=null}updateSelection()}
canvas.addEventListener("pointerup",finishDrag);canvas.addEventListener("pointercancel",finishDrag);
$("mute-selection").addEventListener("click",()=>{if(!selection)return;muted.push({...selection});muted.sort((a,b)=>a.start-b.start);selection=null;drawRanges();updateSelection();status("Muted region added. It will be silent in exported files.")});
$("add-part").addEventListener("click",()=>{if(!selection)return;splitPoints.push(selection.start,selection.end);splitPoints=[...new Set(splitPoints)].sort((a,b)=>a-b);selection=null;drawRanges();updateSelection();$("export-parts").disabled=!splitPoints.length;status("Selection boundaries added as cut points.")});
$("clear-selection").addEventListener("click",()=>{selection=null;updateSelection()});
$("clear-file").addEventListener("click",reset);
fileInput.addEventListener("change",()=>load(fileInput.files?.[0]));
const drop=$("drop-zone");drop.addEventListener("click",e=>{if(e.target!==fileInput)fileInput.click()});drop.addEventListener("dragover",e=>{e.preventDefault();drop.classList.add("dragover")});drop.addEventListener("dragleave",()=>drop.classList.remove("dragover"));drop.addEventListener("drop",e=>{e.preventDefault();drop.classList.remove("dragover");load(e.dataTransfer.files?.[0])});
window.addEventListener("resize",resizeCanvas);
restoreLastAudio();

function youtubeVideoId(value){
 try{
  const u=new URL(value.trim());
  if(u.hostname==="youtu.be")return u.pathname.split("/").filter(Boolean)[0]||"";
  if(!/(^|\.)youtube\.com$/.test(u.hostname))return "";
  if(u.pathname==="/watch")return u.searchParams.get("v")||"";
  const m=u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/);
  return m?.[1]||"";
 }catch{return /^[\w-]{11}$/.test(value.trim())?value.trim():""}
}
function captionText(data){
 const root=data?.transcript||data?.data||data;
 const segments=root?.segments||root?.transcript?.segments||data?.segments||[];
 if(Array.isArray(segments)&&segments.length){
  return segments.map(s=>{
   const sec=Number(s.start??s.startTime??0);
   const stamp=Number.isFinite(sec)?"["+fmt(sec)+"] ":"";
   return stamp+String(s.text??s.content??"").trim();
  }).filter(x=>x.trim()).join("\n");
 }
 if(typeof root?.text==="string")return root.text;
 if(typeof root?.transcript==="string")return root.transcript;
 if(typeof data?.text==="string")return data.text;
 return "";
}
async function fetchYoutubeCaptions(){
 const button=$("get-youtube-captions");
 if(button.disabled)return;
 const id=youtubeVideoId($("youtube-url").value);
 if(!id){$("youtube-caption-status").textContent="Enter a valid YouTube video URL or 11-character video ID.";return}
 button.disabled=true;youtubeTranscript="";$("youtube-transcript").textContent="Checking captions…";
 const status=$("youtube-caption-status");
 try{
  const base="https://transcript-registry.vercel.app";
  status.textContent="Checking the public transcript library…";
  let response=await fetch(base+"/on-demand.json?url="+encodeURIComponent("https://www.youtube.com/watch?v="+id),{cache:"no-store"});
  let data=await response.json();
  if(!response.ok)throw Error(data.error||"Transcript request failed (HTTP "+response.status+").");
  if(data.status==="complete"){
   status.textContent="Transcript found. Loading caption text…";
  }else if(data.job){
   status.textContent="No saved transcript yet. The registry worker may retrieve captions first, or use its own transcription fallback. Waiting for its result…";
   const deadline=Date.now()+180000;
   while(Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,15000));
    response=await fetch(data.job,{cache:"no-store"});
    if(!response.ok)throw Error("Could not check transcript job (HTTP "+response.status+").");
    const job=await response.json();
    status.textContent="Transcript job: "+(job.status||"waiting")+". Checking again…";
    if(job.status==="complete"){data={status:"complete",videoId:id};break}
    if(job.status==="failed"){throw Error(job.error||"The transcript job failed.")}
   }
   if(data.status!=="complete"){status.textContent="Still waiting. You can try again later.";return}
  }else if(data.status==="failed"){throw Error(data.error||"Transcript request failed.")}
  else if(data.status==="rate-limited"){throw Error(data.error||"Registry rate limit reached.")}
  else{throw Error(data.error||"No transcript is available yet.")}
  const jsonUrl=data.json||base+"/youtube/"+id+".json";
  response=await fetch(jsonUrl,{cache:"no-store"});
  if(!response.ok)throw Error("Transcript is not available yet (HTTP "+response.status+").");
  const transcriptData=await response.json();
  youtubeTranscript=captionText(transcriptData);
  if(!youtubeTranscript)throw Error("The registry returned no readable caption segments.");
  $("youtube-transcript").textContent=youtubeTranscript;
  status.textContent="Captions loaded · "+youtubeTranscript.split(/\s+/).filter(Boolean).length+" words · "+(transcriptData.language||transcriptData.transcript?.language||"language not specified")+".";
  $("export-transcripts").disabled=false;
 }catch(e){
  status.textContent="Could not get captions: "+(e?.message||e);
  $("youtube-transcript").textContent="No captions loaded.";
 }finally{button.disabled=false}
}
$("get-youtube-captions").addEventListener("click",fetchYoutubeCaptions);
$("youtube-url").addEventListener("keydown",e=>{if(e.key==="Enter")fetchYoutubeCaptions()});
function parseSrt(source){
 const normalized=source.replace(/^\uFEFF/,"").replace(/\r/g,"").trim();
 if(!normalized)throw Error("The SRT file is empty.");
 const blocks=normalized.split(/\n\s*\n/);
 const entries=[];
 for(const block of blocks){
  const lines=block.split("\n").map(x=>x.trim()).filter(Boolean);
  const timeIndex=lines.findIndex(x=>/^(?:(?:\d{1,2}:)?\d{2}:\d{2})[,.]\d{3}\s+-->\s+(?:(?:\d{1,2}:)?\d{2}:\d{2})[,.]\d{3}/.test(x));
  if(timeIndex<0)continue;
  const match=lines[timeIndex].match(/^((?:\d{1,2}:)?\d{2}:\d{2})[,.](\d{3})\s+-->\s+((?:\d{1,2}:)?\d{2}:\d{2})[,.](\d{3})/);
  if(!match)continue;
  const toSeconds=(clock,ms)=>clock.split(":").reduce((n,v)=>n*60+Number(v),0)+Number(ms)/1000;
  const start=toSeconds(match[1],match[2]);
  const text=lines.slice(timeIndex+1).join(" ").replace(/<[^>]*>/g,"").replace(/\{\\an\d+\}/g,"").trim();
  if(text)entries.push({start,text});
 }
 if(!entries.length)throw Error("No valid SRT subtitle cues were found.");
 return entries.sort((a,b)=>a.start-b.start).map(x=>"["+fmt(x.start)+"] "+x.text).join("\n");
}
$("srt-file").addEventListener("change",async()=>{
 const input=$("srt-file"),f=input.files?.[0];
 if(!f)return;
 try{
  const text=await f.text();
  youtubeTranscript=parseSrt(text);
  $("youtube-transcript").textContent=youtubeTranscript;
  $("youtube-caption-status").textContent="SRT loaded · "+youtubeTranscript.split(/\s+/).filter(Boolean).length+" words · "+f.name;
  $("srt-file-name").textContent=f.name;
  $("export-transcripts").disabled=false;
 }catch(e){
  $("youtube-caption-status").textContent="Could not read SRT: "+(e.message||e);
  $("youtube-transcript").textContent="No captions loaded.";
  $("srt-file-name").textContent="Or load an existing .srt subtitle file";
 }
});
function parseTime(value){const s=value.trim();if(!s)return NaN;if(/^\d+(?:\.\d+)?$/.test(s))return Number(s);const m=s.match(/^(?:(\d+):)?([0-5]?\d)(?:\.(\d+))?$/);if(!m)return NaN;return Number(m[1]||0)*60+Number(m[2])+Number("0."+(m[3]||"0"))}
$("mute-manual").addEventListener("click",()=>{if(!audio)return;const start=parseTime($("mute-start").value),end=parseTime($("mute-end").value);if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>audio.duration||end<=start){status("Enter a valid mute range within the audio duration.");return}muted.push({start,end});muted.sort((a,b)=>a.start-b.start);$("mute-start").value="";$("mute-end").value="";drawRanges();drawWave();status("Muted "+fmt(start)+" to "+fmt(end)+".")});
function wavBlob(start,end){const rate=audio.sampleRate,from=Math.max(0,Math.floor(start*rate)),to=Math.min(audio.length,Math.floor(end*rate)),length=to-from,ch=audio.numberOfChannels;if(length<=0)throw Error("Selected region is empty.");const bytes=new ArrayBuffer(44+length*ch*2),v=new DataView(bytes),write=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};write(0,"RIFF");v.setUint32(4,36+length*ch*2,true);write(8,"WAVE");write(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);v.setUint32(24,rate,true);v.setUint32(28,rate*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);write(36,"data");v.setUint32(40,length*ch*2,true);
 const sources=Array.from({length:ch},(_,c)=>audio.getChannelData(c));let o=44;for(let i=0;i<length;i++){const t=(from+i)/rate;let silence=false;for(const m of muted){if(t>=m.start&&t<m.end){silence=true;break}}for(let c=0;c<ch;c++){let s=silence?0:sources[c][from+i];s=clamp(s,-1,1);v.setInt16(o,s<0?s*32768:s*32767,true);o+=2}}
 return new Blob([bytes],{type:"audio/wav"})}
function outputs(){if(!audio||!file)throw Error("Load an audio file first.");const base=(file.name.replace(/\.[^.]+$/,"")||"audio").replace(/[^\w.-]+/g,"_"),list=[{name:base+"_edited.wav",blob:wavBlob(0,audio.duration)}];const cuts=[0,...splitPoints,audio.duration];for(let i=0;i<cuts.length-1;i++)list.push({name:base+"_part_"+String(i+1).padStart(2,"0")+".wav",blob:wavBlob(cuts[i],cuts[i+1])});return list}
function download(item){const u=URL.createObjectURL(item.blob),a=document.createElement("a");a.href=u;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
$("export-edited").addEventListener("click",()=>{try{download(outputs()[0]);status("Edited WAV exported.")}catch(e){status(e.message)}});
$("export-parts").addEventListener("click",()=>{try{const all=outputs().slice(1);if(!all.length)throw Error("Add at least one split part first.");all.forEach((x,i)=>setTimeout(()=>download(x),i*350));status(all.length+" split WAV file(s) exported.")}catch(e){status(e.message)}});
async function cleanupLegacyASRCache(){
 if(!("caches" in window))return;
 try{
  const names=await caches.keys();
  if(!names.includes("transformers-cache"))return;
  const cache=await caches.open("transformers-cache");
  const keys=await cache.keys();
  const oldModels=keys.filter(r=>/whisper-tiny|moonshine-tiny|onnxruntime-web/i.test(r.url));
  await Promise.all(oldModels.map(r=>cache.delete(r)));
 }catch(e){console.warn("Legacy ASR cache cleanup skipped:",e)}
}
async function unloadTranscriber(){
 if(transcriber){
  try{transcriber.terminate()}catch(e){console.warn("Vosk cleanup:",e)}
  transcriber=null;
 }
 const script=document.querySelector('script[data-stemlab-vosk="1"]');
 if(script)script.remove();
 try{delete window.Vosk}catch(e){window.Vosk=undefined}
}
async function loadTranscriber(){
 if(transcriber)return transcriber;
 asrStatus("Loading Vosk browser engine…");
 try{
  if(!window.Vosk){
   await new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.dataset.stemlabVosk="1";
    script.src="https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js";
    script.onload=resolve;
    script.onerror=()=>reject(new Error("Could not load Vosk browser engine"));
    document.head.appendChild(script);
   });
  }
  asrStatus("Downloading Vosk English model · about 40 MB…");
  transcriber=await window.Vosk.createModel("https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz");
  transcriber.setLogLevel(-2);
  asrStatus("Vosk English is ready in memory.");
  return transcriber;
 }catch(error){
  transcriber=null;
  asrStatus("Vosk load failed: "+(error?.message||error));
  throw error;
 }
}

async function transcribeSamples(samples){
 const recognizer=new transcriber.KaldiRecognizer(16000);
 const context=new AudioContext();
 const buffer=context.createBuffer(1,samples.length,16000);
 buffer.copyToChannel(samples,0);
 let firstResponseResolve,finalResolve,firstResponseDone=false,finalRequested=false;
 let finalText="",partialText="";
 const firstResponse=new Promise((resolve,reject)=>{
  firstResponseResolve=resolve;
  setTimeout(()=>reject(new Error("Vosk did not respond to the audio chunk")),15000);
 });
 recognizer.on("result",message=>{
  const value=(message?.result?.text||"").trim();
  if(value)finalText+=(finalText?" ":"")+value;
  if(!firstResponseDone){
   firstResponseDone=true;
   firstResponseResolve();
  }else if(finalRequested&&finalResolve){
   finalResolve();
   finalResolve=null;
  }
 });
 recognizer.on("partialresult",message=>{
  partialText=(message?.result?.partial||"").trim();
  if(!firstResponseDone){
   firstResponseDone=true;
   firstResponseResolve();
  }
 });
 try{
  recognizer.acceptWaveform(buffer);
  await firstResponse;
  const finalResult=new Promise((resolve,reject)=>{
   finalResolve=resolve;
   setTimeout(()=>reject(new Error("Vosk final-result timeout")),15000);
  });
  finalRequested=true;
  recognizer.retrieveFinalResult();
  await finalResult;
  return (finalText||partialText).trim();
 }finally{
  recognizer.remove();
  await context.close().catch(()=>{});
 }
}
function audioForASR(start,end){
 const targetRate=16000,srcRate=audio.sampleRate,from=Math.floor(start*srcRate),count=Math.max(1,Math.floor((end-start)*targetRate)),channels=Array.from({length:audio.numberOfChannels},(_,c)=>audio.getChannelData(c)),out=new Float32Array(count);
 for(let i=0;i<count;i++){
  const pos=from+i*srcRate/targetRate,idx=Math.floor(pos),frac=pos-idx;let sum=0;
  for(const ch of channels){const a=ch[Math.min(idx,audio.length-1)]||0,b=ch[Math.min(idx+1,audio.length-1)]||0;sum+=(a+(b-a)*frac)/channels.length}
  const time=start+i/targetRate;let silent=false;for(const m of muted){if(time>=m.start&&time<m.end){silent=true;break}}
  out[i]=silent?0:sum;
 }
 return out;
}
async function transcribeWholeFile(){
 await loadTranscriber();
 const chunkSeconds=25,total=Math.ceil(audio.duration/chunkSeconds),parts=[];
 for(let i=0;i<total;i++){
  const start=i*chunkSeconds,end=Math.min(audio.duration,start+chunkSeconds);
  asrStatus("Transcribing full audio · chunk "+(i+1)+" of "+total+" · "+fmt(start)+" – "+fmt(end));
  const samples=audioForASR(start,end);
  const text=await transcribeSamples(samples);
  if(text)parts.push(text);
  wholeTranscript=parts.join(" ").trim();
  $("full-transcript").textContent=wholeTranscript||"Transcribing…";
  samples.fill(0);
 }
 asrStatus("Full-file transcription complete · "+total+" chunks.");
 renderTranscripts();
}
async function transcribeRange(r){
 await loadTranscriber();asrStatus("Transcribing "+fmt(r.start)+" – "+fmt(r.end)+"…");
 const samples=audioForASR(r.start,r.end);
 try{
  const text=await transcribeSamples(samples);
  transcripts.set(r.key,text||"[No speech detected]");
 }finally{samples.fill(0)}
 renderTranscripts();
}
$("load-asr").addEventListener("click",async()=>{if(asrBusy)return;asrBusy=true;$("load-asr").disabled=true;try{if(transcriber){await unloadTranscriber();asrStatus("Vosk unloaded. Memory released.");$("load-asr").textContent="Load Vosk English"}else{await cleanupLegacyASRCache();await loadTranscriber();$("load-asr").textContent="Unload Vosk"} }catch(e){asrStatus("Model load failed: "+(e.message||e))}finally{asrBusy=false;$("load-asr").disabled=false;renderTranscripts()}});
$("transcribe-full").addEventListener("click",async()=>{if(asrBusy||!audio)return;asrBusy=true;renderTranscripts();try{await cleanupLegacyASRCache();await transcribeWholeFile()}catch(e){asrStatus("Full-file transcription failed: "+(e.message||e))}finally{await unloadTranscriber();$("load-asr").textContent="Load Vosk English";asrStatus("Vosk unloaded. Memory released.");asrBusy=false;renderTranscripts()}});
$("transcribe-all").addEventListener("click",async()=>{if(asrBusy||!audio||!splitPoints.length)return;asrBusy=true;renderTranscripts();try{await cleanupLegacyASRCache();const ranges=partRanges();for(let i=0;i<ranges.length;i++){asrStatus("Part "+(i+1)+" of "+ranges.length+" · "+fmt(ranges[i].start)+" – "+fmt(ranges[i].end));await transcribeRange(ranges[i])}asrStatus("Finished transcribing "+ranges.length+" split parts.")}catch(e){asrStatus("Transcription failed: "+(e.message||e))}finally{await unloadTranscriber();$("load-asr").textContent="Load Vosk English";asrBusy=false;renderTranscripts()}});
window.addEventListener("pagehide",()=>{if(transcriber){try{transcriber.terminate()}catch{}transcriber=null}});
$("export-transcripts").addEventListener("click",()=>{const lines=[];for(const r of partRanges()){const t=transcripts.get(r.key);if(t)lines.push("["+fmt(r.start)+" - "+fmt(r.end)+"]\n"+t)}if(wholeTranscript)lines.unshift("FULL AUDIO TRANSCRIPT\n"+wholeTranscript);if(youtubeTranscript)lines.unshift("IMPORTED CAPTIONS / SRT\n"+youtubeTranscript);if(!lines.length)return;download({name:(file?.name.replace(/\.[^.]+$/,"")||"audio")+"_transcript.txt",blob:new Blob([lines.join("\n\n")],{type:"text/plain;charset=utf-8"})})});
$("upload-hf").addEventListener("click",async()=>{
 if(busy)return;const token=$("hf-token").value.trim(),repoName=$("hf-repo").value.trim(),type=$("hf-type").value,folder=$("hf-folder").value.trim().replace(/^\/+|\/+$/g,""),wantFull=$("upload-full").checked,wantParts=$("upload-parts").checked;
 if(!token||!repoName){status("Enter your Hugging Face token and repository ID.");return}if(!/^[^/\s]+\/[^/\s]+$/.test(repoName)){status("Repository ID must look like username/repository-name.");return}if(!wantFull&&!wantParts){status("Choose at least one export type.");return}if(wantParts&&!splitPoints.length){status("No split parts have been added.");return}
 busy=true;const btn=$("upload-hf");btn.disabled=true;$("upload-progress").classList.remove("hidden");$("upload-fill").style.width="0%";
 try{
  const all=outputs(),selected=[];if(wantFull)selected.push(all[0]);if(wantParts)selected.push(...all.slice(1));const prefix=folder?folder+"/":"";
  const files=selected.map(x=>({path:prefix+x.name,content:x.blob}));
  const repo={type,name:repoName};let finalResult;
  const {uploadFilesWithProgress}=await import("https://esm.sh/@huggingface/hub");
  for await (const ev of await uploadFilesWithProgress({repo,accessToken:token,files,commitTitle:"Upload edited audio parts",useWebWorkers:false})){
   const total=ev.total||0,loaded=ev.loaded||0,pct=total?Math.round(loaded/total*100):0;$("upload-fill").style.width=clamp(pct,0,99)+"%";$("upload-detail").textContent=ev.message||ev.type||"Uploading to Hugging Face…";
   if(ev.type==="done")finalResult=ev;
  }
  $("upload-fill").style.width="100%";$("upload-detail").textContent="Upload complete.";status("Uploaded "+selected.length+" file(s) to Hugging Face: "+repoName);
 }catch(e){$("upload-detail").textContent="Upload failed: "+(e.message||e);status("Hugging Face upload failed. Check token permissions, repository ID, and connection.")}
 finally{busy=false;btn.disabled=false}
});
$("mute-manual").disabled=true;drawWave();drawRanges();updateSelection();renderTranscripts();
