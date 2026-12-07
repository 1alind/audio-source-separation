"use strict";
const $=id=>document.getElementById(id);
const canvas=$("waveform"),ctx=canvas.getContext("2d"),player=$("player");
let file=null,audio=null,objectUrl=null,previewUrl=null,selection=null,dragStart=null,dragX=null,muted=[],splitPoints=[],matchedRanges=null,busy=false,importedCaptions="",importedCueRanges=[];
const SAVED_AUDIO_DB="stemlab-editor-files",SAVED_AUDIO_KEY="last-audio";
function audioDb(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(SAVED_AUDIO_DB,2);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains("files"))db.createObjectStore("files");if(!db.objectStoreNames.contains("library"))db.createObjectStore("library");if(!db.objectStoreNames.contains("settings"))db.createObjectStore("settings")};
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
const SAVED_SRT_KEY="last-srt";
let activeAudioStem="",activeSrtLibraryKey="";
const fileStem=name=>String(name||"").split(/[\\/]/).pop().replace(/\.[^.]*$/,"").trim().toLowerCase();
async function storeRecord(store,key,value,remove=false){
 const db=await audioDb();
 try{await new Promise((resolve,reject)=>{const tx=db.transaction(store,"readwrite"),os=tx.objectStore(store);remove?os.delete(key):os.put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Browser storage operation failed"))})}
 finally{db.close()}
}
async function readRecord(store,key){
 const db=await audioDb();
 try{return await new Promise((resolve,reject)=>{const r=db.transaction(store,"readonly").objectStore(store).get(key);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error)})}
 finally{db.close()}
}
async function allLibraryRecords(){
 const db=await audioDb();
 try{return await new Promise((resolve,reject)=>{const r=db.transaction("library","readonly").objectStore("library").getAll();r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>reject(r.error)})}
 finally{db.close()}
}
async function saveLibraryAudio(f,sourcePath=""){
 const stem=fileStem(f.name);if(!stem)throw Error("Audio filename has no usable name.");
 await storeRecord("library","audio:"+stem,{kind:"audio",stem,name:f.name,path:sourcePath||f.name,blob:f,updated:Date.now()});
}
const HAITHAM_AUDIO_API="https://huggingface.co/api/datasets/nobies/haitham-voice-dataset/tree/main/original_audio?recursive=true&expand=false&limit=1000";
const HAITHAM_AUDIO_BASE="https://huggingface.co/datasets/nobies/haitham-voice-dataset/resolve/main/";
async function listHaithamAudioFiles(token){
 const files={audio:[],srt:[]};let url=HAITHAM_AUDIO_API,pages=0;
 const headers={Authorization:"Bearer "+token};
 while(url&&pages++<30){
  const response=await fetch(url,{headers});if(!response.ok)throw Error(response.status===401||response.status===403?"Hugging Face access denied. Check that the token has read access to this private dataset.":"Hugging Face file list failed ("+response.status+").");
  const data=await response.json();if(!Array.isArray(data))throw Error("Unexpected Hugging Face file-list response.");
  for(const item of data){
   if(item.type!=="file"||!item.path)continue;
   if(/\.mp3$/i.test(item.path))files.audio.push(item.path);
   else if(/\.srt$/i.test(item.path))files.srt.push(item.path);
  }
  const link=response.headers.get("Link");const next=link?.split(",").find(x=>/rel="?next"?/.test(x));
  url=next?.match(/<([^>]+)>/)?.[1]||"";
 }
 if(pages>30)throw Error("Too many pages in Hugging Face folder.");
 files.audio=[...new Set(files.audio)].sort((a,b)=>a.localeCompare(b));
 files.srt=[...new Set(files.srt)].sort((a,b)=>a.localeCompare(b));
 return files;
}
async function downloadHaithamAudioLibrary(){
 const btn=$("download-hf-audio"),detail=$("hf-audio-download-status");if(busy)return;
 const token=$("hf-token").value.trim();
 if(!token){detail.textContent="Enter your Hugging Face read token to access the private dataset.";status(detail.textContent);return}
 btn.disabled=true;detail.textContent="Checking private Hugging Face dataset…";
 try{
  const listing=await listHaithamAudioFiles(token);
  const records=await allLibraryRecords();
  const existingAudio=new Set(records.filter(x=>x.kind==="audio").map(x=>x.path||x.name));
  const existingSrt=new Set(records.filter(x=>x.kind==="srt").map(x=>x.sourcePath||x.path||x.name));
  const pending=[
   ...listing.audio.filter(path=>!existingAudio.has(path)).map(path=>({path,kind:"audio"})),
   ...listing.srt.filter(path=>!existingSrt.has(path)).map(path=>({path,kind:"srt"}))
  ];
  if(!pending.length){
   detail.textContent="All "+listing.audio.length+" MP3 and "+listing.srt.length+" SRT files are already saved in this browser.";
   status(detail.textContent);return;
  }
  let done=0,failed=[];
  for(const entry of pending){
   const {path,kind}=entry;
   const url=HAITHAM_AUDIO_BASE+path.split("/").map(encodeURIComponent).join("/");
   try{
    const response=await fetch(url,{headers:{Authorization:"Bearer "+token}});if(!response.ok)throw Error("HTTP "+response.status);
    const blob=await response.blob();if(!blob.size)throw Error("Empty file");
    const name=path.split("/").pop();
    if(kind==="audio")await saveLibraryAudio(new File([blob],name,{type:"audio/mpeg"}),path);
    else await saveLibrarySrt(new File([blob],name,{type:"text/plain"}),null,{originalName:name,sourcePath:path,storageKey:"srt-hf:"+fileStem(name)});
   }catch(e){failed.push(path+": "+(e.message||e))}
   done++;detail.textContent="Downloaded "+done+"/"+pending.length+" · "+failed.length+" failed";
   status("Saving Hugging Face "+(kind==="audio"?"MP3":"SRT")+" "+done+"/"+pending.length+"…");
  }
  // Link Hugging Face subtitles to audio with the exact same filename stem.
  let linkedNow=0;
  let latest=await allLibraryRecords();
  const audioByStem=new Map(latest.filter(x=>x.kind==="audio").map(x=>[x.stem,x]));
  for(const sub of latest.filter(x=>x.kind==="srt"&&!x.confirmed&&x.sourcePath)){
   const matchingAudio=audioByStem.get(sub.stem);
   if(!matchingAudio)continue;
   const targetKey="srt:"+matchingAudio.stem;
   const existingPair=await readRecord("library",targetKey);
   if(existingPair?.confirmed)continue;
   const pairedFile=new File([await sub.blob.arrayBuffer()],matchingAudio.stem+".srt",{type:"text/plain"});
   await saveLibrarySrt(pairedFile,matchingAudio.name,{originalName:sub.name,sourcePath:sub.sourcePath});
   if(sub.storageKey&&sub.storageKey!==targetKey)await storeRecord("library",sub.storageKey,null,true);
   linkedNow++;
  }
  await renderFileLibrary();
  const failedPaths=new Set(failed.map(x=>x.split(": ")[0]));
  const savedAudio=pending.filter(x=>x.kind==="audio"&&!failedPaths.has(x.path)).length;
  const savedSrt=pending.filter(x=>x.kind==="srt"&&!failedPaths.has(x.path)).length;
  detail.textContent="Saved "+savedAudio+" MP3 and "+savedSrt+" SRT file(s); linked "+linkedNow+" matching pairs by filename. "+(failed.length?failed.length+" failed.":"Sync complete.");
  if(failed.length)console.warn("Hugging Face download failures:",failed);
  status(detail.textContent);
 }catch(e){detail.textContent="Download failed: "+(e.message||e);status(detail.textContent)}
 finally{btn.disabled=false}
}
async function saveLibrarySrt(f,audioName=null,options={}){
 const stem=fileStem(audioName||f.name);if(!stem)throw Error("SRT filename has no usable name.");
 const key=options.storageKey||"srt:"+stem;
 await storeRecord("library",key,{kind:"srt",stem,name:f.name,blob:f,updated:Date.now(),confirmed:!!audioName,audioStem:audioName?stem:"",originalName:options.originalName||f.name,sourcePath:options.sourcePath||"",storageKey:key});
}
async function restorePairedSrt(audioName){
 const stem=fileStem(audioName);activeAudioStem=stem;activeSrtLibraryKey="";
 const saved=await readRecord("library","srt:"+stem);
 if(!saved?.blob||!saved.confirmed){importedCueRanges=[];importedCaptions="";matchedRanges=null;splitPoints=[];syncCaptionText();$("srt-file-name").textContent="No confirmed SRT linked";$("imported-caption-status").textContent="No confirmed subtitle match for this audio."; $("split-to-captions").disabled=true;$("export-captions").disabled=true;$("export-srt").disabled=true;$("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;drawRanges();return}
 activeSrtLibraryKey="srt:"+stem;
 importedCueRanges=parseSrt(await saved.blob.text());matchedRanges=null;splitPoints=[];syncCaptionText();
 $("srt-file-name").textContent=saved.name;$("imported-caption-status").textContent="Restored paired SRT · "+importedCueRanges.length+" cues";
 $("split-to-captions").disabled=!audio;$("export-captions").disabled=false;$("export-srt").disabled=false;
 $("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;drawRanges();
}
function clearImportedSrt(message="No subtitle file loaded."){
 activeSrtLibraryKey="";importedCueRanges=[];importedCaptions="";matchedRanges=null;splitPoints=[];syncCaptionText();
 $("srt-file-name").textContent="No SRT loaded";$("imported-caption-status").textContent=message;
 $("split-to-captions").disabled=true;$("export-captions").disabled=true;$("export-srt").disabled=true;
 $("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;$("export-parts").disabled=true;
 drawRanges();if(audio)drawWave();
}
async function renderFileLibrary(){
 const box=$("browser-file-library");if(!box)return;
 try{
  const records=await allLibraryRecords();
  const audios=records.filter(x=>x.kind==="audio").sort((a,b)=>a.name.localeCompare(b.name));
  const srts=records.filter(x=>x.kind==="srt").sort((a,b)=>a.name.localeCompare(b.name));
  const pairedSrtByAudio=new Map(srts.filter(x=>x.confirmed).map(x=>[x.audioStem||x.stem,x]));
  box.replaceChildren();
  if(!audios.length&&!srts.length){box.textContent="No files saved in this browser yet.";await renderSrtMatchSuggestions(records);return}
  const heading=(name,count)=>{
   const el=document.createElement("div");el.className="section-label";el.style.margin="10px 0 4px";
   el.textContent=name+" · "+count;box.append(el);
  };
  if(audios.length){
   heading("AUDIO",audios.length);
   for(const item of audios){
    const row=document.createElement("div");row.className="range-item";
    const info=document.createElement("span");
    info.textContent=item.name+" · "+(item.blob?.size/1048576||0).toFixed(1)+" MB";
    const loadBtn=document.createElement("button");loadBtn.type="button";loadBtn.textContent="Load";
    loadBtn.addEventListener("click",async()=>{await load(item.blob,false);status("Loaded "+item.name+" from browser storage.")});
    const delBtn=document.createElement("button");delBtn.type="button";delBtn.textContent="Delete";
    delBtn.addEventListener("click",async()=>{
     await storeRecord("library","audio:"+item.stem,null,true);
     if(activeAudioStem===item.stem){await forgetLastAudio();activeAudioStem=""}
     await renderFileLibrary();status("Deleted "+item.name+" from browser storage.");
    });
    const linkedSrt=pairedSrtByAudio.get(item.stem);
    if(linkedSrt){
     const testBtn=document.createElement("button");testBtn.type="button";testBtn.textContent="Test Pair";
     testBtn.addEventListener("click",async()=>{
      const existing=row.querySelector(".hf-pair-test");
      if(existing){const player=existing.querySelector("audio");if(player)player.pause();if(existing.dataset.url)URL.revokeObjectURL(existing.dataset.url);existing.remove();testBtn.textContent="Test Pair";return}
      try{
       const current=await allLibraryRecords();
       const linkedAudio=current.find(x=>x.kind==="audio"&&x.stem===(item.audioStem||item.stem));
       if(!linkedAudio)throw Error("Matching MP3 is not saved in this browser.");
       const cuesData=parseSrt(await linkedSrt.blob.text());
       const preview=document.createElement("div");preview.className="srt-match-preview hf-pair-test";
       const player=document.createElement("audio");player.controls=true;player.preload="metadata";
       const url=URL.createObjectURL(linkedAudio.blob);preview.dataset.url=url;player.src=url;
       const cueList=document.createElement("div");cueList.className="srt-match-cues";
       for(const cue of cuesData){const line=document.createElement("div");line.textContent=fmt(cue.start)+"–"+fmt(cue.end)+"  "+cue.text;cueList.append(line)}
       preview.append(player,cueList);row.after(preview);testBtn.textContent="Close Test";
       try{await player.play()}catch(e){status("Press Play to test the matched MP3 and SRT.")}
      }catch(e){status("Pair test failed: "+(e.message||e))}
     });
     row.append(info,loadBtn,testBtn,delBtn);
    }else row.append(info,loadBtn,delBtn);
    box.append(row);
   }
  }
  if(srts.length){
   heading("SUBTITLES",srts.length);
   for(const item of srts){
    const row=document.createElement("div");row.className="range-item";
    const info=document.createElement("span");info.textContent=item.name+" · "+(item.blob?.size/1024||0).toFixed(1)+" KB"+(item.confirmed?" · linked to "+(item.audioStem||item.stem)+".mp3":" · awaiting match");
    const loadBtn=document.createElement("button");loadBtn.type="button";loadBtn.textContent="Load";
    loadBtn.addEventListener("click",async()=>{
     try{
      importedCueRanges=parseSrt(await item.blob.text());matchedRanges=null;splitPoints=[];syncCaptionText();
      $("srt-file-name").textContent=item.name;
      $("imported-caption-status").textContent="Loaded from browser storage · "+importedCueRanges.length+" cues";
      $("split-to-captions").disabled=!audio;$("export-captions").disabled=false;$("export-srt").disabled=false;
      $("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;
      if(audio&&fileStem(file?.name)===item.stem)activeAudioStem=item.stem;
      activeSrtLibraryKey=item.confirmed&&audio&&fileStem(file?.name)===item.stem?(item.storageKey||"srt:"+item.stem):"";
      await saveLastSrt(new File([await item.blob.arrayBuffer()],item.name,{type:"text/plain"}));
      drawRanges();drawWave();status("Loaded "+item.name+" from browser storage.");
     }catch(e){status("Could not load "+item.name+": "+(e.message||e))}
    });
    const delBtn=document.createElement("button");delBtn.type="button";delBtn.textContent="Delete";
    delBtn.addEventListener("click",async()=>{
     const removeKey=item.storageKey||(item.confirmed?"srt:"+item.audioStem:"srt:"+item.stem);
     await storeRecord("library",removeKey,null,true);
     await forgetLastSrt();
     if(activeAudioStem===(item.audioStem||item.stem))await restorePairedSrt(file?.name||item.name);
     else if(!activeAudioStem)clearImportedSrt();
     await renderFileLibrary();status("Deleted "+item.name+" from browser storage.");
    });
    row.append(info,loadBtn,delBtn);box.append(row);
   }
  }
  await renderSrtMatchSuggestions(records);
 }catch(e){box.textContent="Could not read browser library: "+(e.message||e)}
}
async function saveHfSettings(){
 const value={token:$("hf-token").value,repo:$("hf-repo").value,type:$("hf-type").value,folder:$("hf-folder").value,speaker:$("speaker-id").value,uploadFull:$("upload-full").checked,uploadParts:$("upload-parts").checked};
 await storeRecord("settings","hugging-face",value);
}
async function restoreHfSettings(){
 try{const s=await readRecord("settings","hugging-face");if(!s)return;
 $("hf-token").value=s.token||"";$("hf-repo").value=s.repo||"";$("hf-type").value=s.type||"dataset";$("hf-folder").value=s.folder??"audio-edits";$("speaker-id").value=s.speaker||"speaker_01";$("upload-full").checked=s.uploadFull!==false;$("upload-parts").checked=s.uploadParts!==false;
 }catch(e){status("Could not restore Hugging Face settings: "+(e.message||e))}
}
let hfSaveTimer=null;
function queueHfSettingsSave(){clearTimeout(hfSaveTimer);hfSaveTimer=setTimeout(()=>saveHfSettings().catch(e=>status("Could not save Hugging Face settings: "+(e.message||e))),250)}

async function saveLastSrt(f){
 const db=await audioDb();
 try{
  await new Promise((resolve,reject)=>{
   const tx=db.transaction("files","readwrite");
   tx.objectStore("files").put({blob:f,name:f.name},SAVED_SRT_KEY);
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
   tx.onabort=()=>reject(tx.error||new Error("SRT save was cancelled"));
  });
 }finally{db.close()}
}
async function getLastSrt(){
 const db=await audioDb();
 try{
  return await new Promise((resolve,reject)=>{
   const request=db.transaction("files","readonly").objectStore("files").get(SAVED_SRT_KEY);
   request.onsuccess=()=>resolve(request.result||null);
   request.onerror=()=>reject(request.error);
  });
 }finally{db.close()}
}
async function forgetLastSrt(){
 const db=await audioDb();
 try{
  await new Promise((resolve,reject)=>{
   const tx=db.transaction("files","readwrite");
   tx.objectStore("files").delete(SAVED_SRT_KEY);
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
   tx.onabort=()=>reject(tx.error||new Error("SRT delete was cancelled"));
  });
 }finally{db.close()}
}
async function restoreLastSrt(){
 try{
  const saved=await getLastSrt();
  if(saved?.blob instanceof Blob){
   if(activeAudioStem)return await restorePairedSrt(file?.name||activeAudioStem);
   const source=await saved.blob.text();
   importedCueRanges=parseSrt(source);
   syncCaptionText();
   $("imported-captions").textContent=importedCaptions;
   $("imported-caption-status").textContent="Restored saved SRT · "+importedCueRanges.length+" cues";
   $("srt-file-name").textContent=saved.name||"Saved subtitle file";
   $("split-to-captions").disabled=!audio;
   $("export-captions").disabled=false;$("export-srt").disabled=false;
   drawRanges();drawWave();
   status("Restored your SRT subtitles from this browser.");
  }
 }catch(e){status("Could not restore saved SRT: "+(e.message||e))}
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
function partRanges(){if(matchedRanges)return matchedRanges;const cuts=[0,...splitPoints,audio.duration];return cuts.slice(0,-1).map((start,i)=>({start,end:cuts[i+1],key:start.toFixed(3)+"-"+cuts[i+1].toFixed(3)}))}
function playPart(start,end){
 if(!audio||!objectUrl||!(end>start))return;
 player.pause();
 if(player.src!==objectUrl){player.src=objectUrl;player.load()}
 player.ontimeupdate=null;
 const begin=()=>{
  player.currentTime=start;
  const startPlayback=()=>{
   player.removeEventListener("seeked",startPlayback);
   player.ontimeupdate=()=>{
    if(player.currentTime>=end){
     player.pause();player.currentTime=end;player.ontimeupdate=null;
     status("Finished part "+fmt(start)+" to "+fmt(end)+".");
    }
   };
   player.play().then(()=>status("Playing part "+fmt(start)+" to "+fmt(end)+"."))
    .catch(e=>{player.ontimeupdate=null;status("Could not play part: "+e.message)});
  };
  if(Math.abs(player.currentTime-start)<0.025)startPlayback();
  else player.addEventListener("seeked",startPlayback,{once:true});
 };
 if(player.readyState>=1)begin();
 else player.addEventListener("loadedmetadata",begin,{once:true});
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
let srtSaveTimer=null;
function syncPartBoundaries(){
 if(!matchedRanges)return;
 splitPoints=[...new Set(matchedRanges.flatMap(x=>[x.start,x.end]).filter(t=>t>0&&audio&&t<audio.duration))].sort((a,b)=>a-b);
 $("part-count").textContent=matchedRanges.length;
 $("export-parts").disabled=!matchedRanges.length;
}
function syncCaptionText(){
 importedCaptions=importedCueRanges.map(x=>"["+fmt(x.start)+"] "+x.text).join("\n");
 $("imported-captions").textContent=importedCaptions||"No captions loaded.";
}
function srtTimestamp(seconds){
 const ms=Math.max(0,Math.round(seconds*1000));
 const h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),mill=ms%1000;
 return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0")+","+String(mill).padStart(3,"0");
}
function serializeSrt(cues){
 return cues.map((x,i)=>(i+1)+"\n"+srtTimestamp(x.start)+" --> "+srtTimestamp(x.end)+"\n"+(x.text||"").trim()).join("\n\n")+"\n";
}
function queueSrtSave(){
 if(srtSaveTimer)clearTimeout(srtSaveTimer);
 srtSaveTimer=setTimeout(async()=>{
  try{
   if(!importedCueRanges.length)return;
   const blob=new Blob([serializeSrt(importedCueRanges)],{type:"text/plain;charset=utf-8"});
   const name=($("srt-file-name").textContent||"captions.srt").replace(/^Saved subtitle file$/,"captions.srt");
   await saveLastSrt(new File([blob],name.endsWith(".srt")?name:"edited-captions.srt",{type:"text/plain;charset=utf-8"}));
   // Keep edits on the confirmed library pair, not only in the temporary last-SRT slot.
   if(activeSrtLibraryKey){
    const key=activeSrtLibraryKey,paired=await readRecord("library",key);
    if(paired?.confirmed){
     const editedFile=new File([blob],paired.name||activeAudioStem+".srt",{type:"text/plain;charset=utf-8"});
     await storeRecord("library",key,{...paired,blob:editedFile,updated:Date.now()});
    }
   }
   await renderFileLibrary();
   $("imported-caption-status").textContent="Edited SRT saved in this browser · "+importedCueRanges.length+" cues";
  }catch(e){$("imported-caption-status").textContent="Could not save SRT edits: "+(e.message||e)}
 },350);
}
function drawRanges(){
 $("mute-count").textContent=muted.length;
 $("part-count").textContent=matchedRanges?matchedRanges.length:splitPoints.length;
 const render=(id,arr,kind)=>{
  const box=$(id);box.replaceChildren();
  if(!arr.length){
   const p=document.createElement("p");p.className="empty-state";
   p.textContent=kind==="mute"?"No muted regions yet.":"Click the waveform to add a cut point.";
   box.append(p);return;
  }
  arr.forEach((r,i)=>{
   const row=document.createElement("div");row.className="range-item";
   const label=document.createElement("span");
   label.textContent=kind==="mute"?"Mute "+fmt(r.start)+" – "+fmt(r.end):"Cut "+(i+1)+" at "+fmt(r);
   if(kind==="cut"){
    const listen=document.createElement("button");listen.type="button";listen.textContent="▶ Listen";
    listen.title="Listen to this split part";
    listen.addEventListener("click",()=>{const ranges=partRanges();const part=ranges[i];if(part)playPart(part.start,part.end)});
    row.append(label,listen);
   }else row.append(label);
   const del=document.createElement("button");del.type="button";del.textContent="×";del.title="Remove";
   del.addEventListener("click",()=>{
    arr.splice(i,1);drawRanges();drawWave();
    if(kind==="cut")$("export-parts").disabled=matchedRanges?!matchedRanges.length:!splitPoints.length;
   });
   row.append(del);box.append(row);
  });
 };
 render("mute-list",muted,"mute");
 if(matchedRanges){
  const box=$("part-list");box.replaceChildren();
  matchedRanges.forEach((r,i)=>{
   const row=document.createElement("div");row.className="range-item";
   const details=document.createElement("div");details.className="part-details";
   const label=document.createElement("span");label.className="part-time";label.textContent="Part "+(i+1);
   const times=document.createElement("div");times.className="part-time-edit";
   const startInput=document.createElement("input");startInput.type="text";startInput.inputMode="decimal";startInput.setAttribute("aria-label","Part "+(i+1)+" start time");startInput.value=fmt(r.start);
   const endInput=document.createElement("input");endInput.type="text";endInput.inputMode="decimal";endInput.setAttribute("aria-label","Part "+(i+1)+" end time");endInput.value=fmt(r.end);
   const updateTime=(strict=false)=>{
    const start=parseTime(startInput.value),end=parseTime(endInput.value);
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||(audio&&end>audio.duration)){
     if(strict){startInput.value=fmt(r.start);endInput.value=fmt(r.end);status("Invalid part timing. Use MM:SS or seconds, within the audio duration.");}
     return;
    }
    r.start=start;r.end=end;syncPartBoundaries();drawWave();label.textContent="Part "+(i+1)+" · "+fmt(r.start)+" – "+fmt(r.end);
    queueSrtSave();status("Updated part "+(i+1)+" timing.");
   };
   startInput.addEventListener("input",()=>updateTime(false));endInput.addEventListener("input",()=>updateTime(false));
   startInput.addEventListener("change",()=>updateTime(true));endInput.addEventListener("change",()=>updateTime(true));
   times.append(startInput,endInput);details.append(label,times);
   const caption=document.createElement("textarea");caption.className="part-caption-edit";caption.rows=2;caption.value=r.text||"";caption.setAttribute("aria-label","Part "+(i+1)+" subtitle text");
   caption.addEventListener("input",()=>{r.text=caption.value;syncCaptionText();queueSrtSave()});
   details.append(caption);
   const listen=document.createElement("button");listen.type="button";listen.textContent="▶ Listen";
   listen.addEventListener("click",()=>playPart(r.start,r.end));
   const del=document.createElement("button");del.type="button";del.textContent="×";del.title="Remove segment";
   del.addEventListener("click",()=>{
    matchedRanges.splice(i,1);
    importedCueRanges=importedCueRanges.filter(x=>x!==r);
    syncCaptionText();queueSrtSave();
    splitPoints=[...new Set(matchedRanges.flatMap(x=>[x.start,x.end]).filter(t=>t>0&&audio&&t<audio.duration))].sort((x,y)=>x-y);
    drawRanges();drawWave();$("export-parts").disabled=!matchedRanges.length;$("export-tts-dataset").disabled=!matchedRanges.length;$("upload-complete-tts-hf").disabled=!matchedRanges.length;
   });
   row.append(details,listen,del);box.append(row);
  });
 }else render("part-list",splitPoints,"cut");
}
function reset(){activeAudioStem="";activeSrtLibraryKey="";matchedRanges=null;importedCueRanges=[];forgetLastAudio().catch(e=>console.warn("Saved audio cleanup failed:",e));forgetLastSrt().catch(e=>console.warn("Saved SRT cleanup failed:",e));if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;importedCaptions="";$("imported-captions").textContent="No captions loaded yet.";$("imported-caption-status").textContent="No subtitle file loaded.";file=null;audio=null;selection=null;muted=[];splitPoints=[];$("split-to-captions").disabled=true;$("export-captions").disabled=true;$("export-srt").disabled=true;$("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;player.removeAttribute("src");player.load();$("file-summary").classList.add("hidden");$("export-edited").disabled=true;$("export-parts").disabled=true;$("upload-hf").disabled=true;$("mute-manual").disabled=true;drawRanges();updateSelection();status("Choose an audio file to begin.")}
async function load(f,save=true){if(!f)return;status("Decoding "+f.name+"…");try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error("Web Audio is unavailable in this browser.");const ac=new AC();audio=await ac.decodeAudioData(await f.arrayBuffer());await ac.close();file=f;activeAudioStem=fileStem(f.name);if(save){try{await saveLastAudio(f);await saveLibraryAudio(f)}catch(e){console.warn("Could not save audio in browser storage:",e)}}await restorePairedSrt(f.name);await renderFileLibrary();if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=URL.createObjectURL(f);player.src=objectUrl;$("file-name").textContent=f.name;$("file-meta").textContent=(f.size/1048576).toFixed(2)+" MB · "+fmt(audio.duration)+" · "+audio.sampleRate+" Hz · "+audio.numberOfChannels+" ch";$("file-summary").classList.remove("hidden");muted=[];splitPoints=[];matchedRanges=null;selection=null;$("export-parts").disabled=true;$("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;$("split-to-captions").disabled=!importedCueRanges.length;$("export-captions").disabled=!importedCaptions;$("export-srt").disabled=!importedCueRanges.length;drawRanges();resizeCanvas();updateSelection();$("export-edited").disabled=false;$("upload-hf").disabled=false;$("mute-manual").disabled=false;status("Ready. Drag on the waveform to select a range.")}catch(e){reset();status("Could not decode audio: "+(e.message||e))}}
canvas.addEventListener("pointerdown",e=>{if(!audio)return;canvas.setPointerCapture(e.pointerId);const r=canvas.getBoundingClientRect();dragStart=xTime(e.clientX-r.left);dragX=e.clientX;selection={start:dragStart,end:dragStart};updateSelection()});
canvas.addEventListener("pointermove",e=>{if(dragStart===null||!audio)return;const r=canvas.getBoundingClientRect(),t=xTime(e.clientX-r.left);selection={start:Math.min(dragStart,t),end:Math.max(dragStart,t)};updateSelection()});
function finishDrag(e){if(dragStart===null)return;const wasClick=Math.abs((e?.clientX??dragX)-dragX)<6,point=dragStart;dragStart=null;dragX=null;if(wasClick&&audio){matchedRanges=null;$("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;selection=null;const minGap=.05;if(point>minGap&&point<audio.duration-minGap&&!splitPoints.some(t=>Math.abs(t-point)<minGap)){splitPoints.push(point);splitPoints.sort((a,b)=>a-b);$("export-parts").disabled=false;status("Cut point added at "+fmt(point)+". Click again to add more.")}else status("A cut point already exists there or the point is too close to an edge.");drawRanges()}else if(selection&&selection.end-selection.start<.04){selection=null}updateSelection()}
canvas.addEventListener("pointerup",finishDrag);canvas.addEventListener("pointercancel",finishDrag);
$("mute-selection").addEventListener("click",()=>{if(!selection)return;muted.push({...selection});muted.sort((a,b)=>a.start-b.start);selection=null;drawRanges();updateSelection();status("Muted region added. It will be silent in exported files.")});
$("add-part").addEventListener("click",()=>{if(!selection)return;matchedRanges=null;$("export-tts-dataset").disabled=true;$("upload-complete-tts-hf").disabled=true;splitPoints.push(selection.start,selection.end);splitPoints=[...new Set(splitPoints)].sort((a,b)=>a-b);selection=null;drawRanges();updateSelection();$("export-parts").disabled=!splitPoints.length;status("Selection boundaries added as cut points.")});
$("clear-selection").addEventListener("click",()=>{selection=null;updateSelection()});
$("clear-file").addEventListener("click",reset);

window.addEventListener("resize",resizeCanvas);

function parseSrt(source){
 const clean=source.replace(/^\uFEFF/,"").replace(/\r/g,"");
 const blocks=clean.split(/\n{2,}/);
 const entries=[];
 for(const block of blocks){
  const lines=block.split("\n").map(x=>x.trim()).filter(Boolean);
  const timeIndex=lines.findIndex(x=>/^(?:(?:\d{1,2}:)?\d{2}:\d{2})[,.]\d{3}\s+-->\s+(?:(?:\d{1,2}:)?\d{2}:\d{2})[,.]\d{3}/.test(x));
  if(timeIndex<0)continue;
  const match=lines[timeIndex].match(/^((?:\d{1,2}:)?\d{2}:\d{2})[,.](\d{3})\s+-->\s+((?:\d{1,2}:)?\d{2}:\d{2})[,.](\d{3})/);
  if(!match)continue;
  const toSeconds=(clock,ms)=>clock.split(":").reduce((n,v)=>n*60+Number(v),0)+Number(ms)/1000;
  const start=toSeconds(match[1],match[2]),end=toSeconds(match[3],match[4]);
  const text=lines.slice(timeIndex+1).join(" ").replace(/<[^>]*>/g,"").replace(/\{\\an\d+\}/g,"").trim();
  if(text&&end>start)entries.push({start,end,text});
 }
 if(!entries.length)throw Error("No valid SRT subtitle cues were found.");
 return entries.sort((a,b)=>a.start-b.start);
}
async function blobDuration(blob){
 const url=URL.createObjectURL(blob),probe=new Audio();probe.preload="metadata";probe.src=url;
 try{return await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error("Audio duration check timed out.")),15000);
  probe.onloadedmetadata=()=>{clearTimeout(timer);Number.isFinite(probe.duration)&&probe.duration>0?resolve(probe.duration):reject(Error("Could not read audio duration."))};
  probe.onerror=()=>{clearTimeout(timer);reject(Error("Could not read audio metadata."))};
 })}finally{probe.pause();probe.removeAttribute("src");probe.load();URL.revokeObjectURL(url)}
}
const matchDurationCache=new Map();
async function renderSrtMatchSuggestions(records=null){
 const host=$("srt-match-results");if(!host)return;
 records=records||await allLibraryRecords();
 const audios=records.filter(x=>x.kind==="audio"),pending=records.filter(x=>x.kind==="srt"&&!x.confirmed&&x.blob);
 host.replaceChildren();
 const occupied=new Set(records.filter(x=>x.kind==="srt"&&x.confirmed).map(x=>x.audioStem||x.stem));
 const unmatched=audios.filter(x=>!occupied.has(x.stem)).length;
 const summary=document.createElement("div");summary.className="srt-match-summary";
 summary.textContent=unmatched+" of "+audios.length+" MP3 files still need an SRT match · "+(audios.length-unmatched)+" matched";
 host.append(summary);
 if(!audios.length){const msg=document.createElement("p");msg.textContent="Sync audio first.";host.append(msg);return}
 if(!pending.length)return
 const rejected=new Set(records.filter(x=>x.kind==="srt-match-reject").map(x=>x.srtId+"|"+x.audioStem));
 const parsed=[];
 for(const item of pending){
  try{parsed.push({item,cues:parseSrt(await item.blob.text()),id:item.id||("legacy-"+(item.storageKey||item.name)+"-"+(item.updated||0))})}
  catch(e){parsed.push({item,error:e.message,id:item.id||("legacy-"+item.name)})}
 }
 const audioData=[];
 for(const item of audios){
  try{let duration=matchDurationCache.get(item.stem);if(!duration){duration=await blobDuration(item.blob);matchDurationCache.set(item.stem,duration)}audioData.push({item,duration})}
  catch(e){audioData.push({item,error:e.message})}
 }
 const pairs=[];
 for(const srt of parsed){
  if(srt.error)continue;
  const end=Math.max(...srt.cues.map(c=>c.end));
  for(const a of audioData){
   if(a.error||occupied.has(a.item.stem)||rejected.has(srt.id+"|"+a.item.stem))continue;
   const difference=Math.abs(a.duration-end),ratio=difference/Math.max(a.duration,end,1);
   pairs.push({srt,audio:a.item,duration:a.duration,end,difference,ratio});
  }
 }
 pairs.sort((a,b)=>a.ratio-b.ratio);
 const assignedSrt=new Set(),assignedAudio=new Set(),suggestions=new Map();
 for(const pair of pairs){if(assignedSrt.has(pair.srt.id)||assignedAudio.has(pair.audio.stem))continue;assignedSrt.add(pair.srt.id);assignedAudio.add(pair.audio.stem);suggestions.set(pair.srt.id,pair)}
 for(const srt of parsed){
  const card=document.createElement("div");card.className="srt-match-card";
  const title=document.createElement("strong");title.textContent=srt.item.name;card.append(title);
  if(srt.error){const msg=document.createElement("p");msg.textContent="Invalid SRT: "+srt.error;card.append(msg);host.append(card);continue}
  const pair=suggestions.get(srt.id);
  if(!pair){const msg=document.createElement("p");msg.textContent="No unused MP3 candidate. Check confirmed matches or rejected candidates.";card.append(msg);host.append(card);continue}
  const confidence=pair.ratio<=.02?"High":pair.ratio<=.08?"Medium":"Low";
  const detail=document.createElement("p");detail.textContent=pair.audio.name+" · MP3 "+fmt(pair.duration)+" · SRT ends "+fmt(pair.end)+" · difference "+fmt(pair.difference)+" · "+confidence+" confidence";card.append(detail);
  const actions=document.createElement("div");actions.className="srt-match-actions";
  const test=document.createElement("button");test.type="button";test.className="action-button secondary";test.textContent="Test Match";
  const confirm=document.createElement("button");confirm.type="button";confirm.className="action-button";confirm.textContent="Confirm";
  const reject=document.createElement("button");reject.type="button";reject.className="action-button subtle";reject.textContent="Reject";
  const deleteSrt=document.createElement("button");deleteSrt.type="button";deleteSrt.className="action-button subtle";deleteSrt.textContent="Delete SRT";
  actions.append(test,confirm,reject,deleteSrt);card.append(actions);
  deleteSrt.addEventListener("click",async()=>{
   const key=srt.item.storageKey||"srt:"+srt.item.stem;
   await storeRecord("library",key,null,true);
   for(const r of records.filter(x=>x.kind==="srt-match-reject"&&x.srtId===srt.id))await storeRecord("library","srt-match-reject:"+srt.id+":"+r.audioStem,null,true);
   await forgetLastSrt();
   if(activeAudioStem===(srt.item.audioStem||srt.item.stem))await restorePairedSrt(file?.name||srt.item.name);
   else if(!activeAudioStem)clearImportedSrt();
   await renderFileLibrary();status("Deleted "+srt.item.name+" from browser storage.");
  });
  let preview=null,previewUrl="";
  test.addEventListener("click",async()=>{
   if(preview){preview.remove();preview=null;URL.revokeObjectURL(previewUrl);previewUrl="";test.textContent="Test Match";return}
   preview=document.createElement("div");preview.className="srt-match-preview";
   const audioPlayer=document.createElement("audio");audioPlayer.controls=true;audioPlayer.preload="metadata";previewUrl=URL.createObjectURL(pair.audio.blob);audioPlayer.src=previewUrl;
   const cues=document.createElement("div");cues.className="srt-match-cues";
   for(const cue of srt.cues){const line=document.createElement("div");line.textContent=fmt(cue.start)+"–"+fmt(cue.end)+"  "+cue.text;cues.append(line)}
   preview.append(audioPlayer,cues);card.append(preview);test.textContent="Close Test";
   try{await audioPlayer.play()}catch(e){status("Press Play in the test player to listen.")}
  });
  reject.addEventListener("click",async()=>{
   await storeRecord("library","srt-match-reject:"+srt.id+":"+pair.audio.stem,{kind:"srt-match-reject",srtId:srt.id,audioStem:pair.audio.stem});
   if(previewUrl)URL.revokeObjectURL(previewUrl);
   await renderFileLibrary();status("Rejected "+pair.audio.name+" for "+srt.item.name+".");
  });
  confirm.addEventListener("click",async()=>{
   confirm.disabled=true;
   try{
    const targetKey="srt:"+pair.audio.stem,sourceKey=srt.item.storageKey||(!srt.item.confirmed?"srt:"+srt.item.stem:"");
    if(sourceKey&&sourceKey!==targetKey)await storeRecord("library",sourceKey,null,true);
    const renamed=new File([await srt.item.blob.arrayBuffer()],pair.audio.stem+".srt",{type:"text/plain"});
    await saveLibrarySrt(renamed,pair.audio.name,{originalName:srt.item.name});
    for(const r of records.filter(x=>x.kind==="srt-match-reject"&&x.srtId===srt.id))await storeRecord("library","srt-match-reject:"+srt.id+":"+r.audioStem,null,true);
    if(activeAudioStem===pair.audio.stem&&file)await restorePairedSrt(file.name);
    await renderFileLibrary();status("Confirmed: "+srt.item.name+" linked as "+pair.audio.stem+".srt to "+pair.audio.name+".");
   }catch(e){confirm.disabled=false;status("Could not save match: "+(e.message||e))}
  });
  host.append(card);
 }
}
$("split-to-captions").addEventListener("click",()=>{
 if(!audio||!importedCueRanges.length)return;
 const valid=importedCueRanges.filter(r=>r.start>=0&&r.end<=audio.duration&&r.end>r.start);
 if(!valid.length){status("No subtitle timestamps fit within this audio file.");return}
 matchedRanges=valid;
 matchedRanges.forEach((r,i)=>{r.key="caption-"+(i+1)});
 $("export-tts-dataset").disabled=false;$("upload-complete-tts-hf").disabled=false;
 splitPoints=[...new Set(matchedRanges.flatMap(r=>[r.start,r.end]).filter(t=>t>0&&t<audio.duration))].sort((a,b)=>a-b);
 selection=null;drawRanges();updateSelection();$("export-parts").disabled=false;
 status("Created "+matchedRanges.length+" audio parts using the SRT cue timestamps.");
 if(valid.length!==importedCueRanges.length)status("Created "+valid.length+" parts. "+(importedCueRanges.length-valid.length)+" subtitle cues were outside the audio duration.");
});
$("export-srt").addEventListener("click",()=>{
 if(!importedCueRanges.length)return;
 const name=($("srt-file-name").textContent||"captions.srt").replace(/^Saved subtitle file$/,"captions.srt").replace(/\.srt$/i,"")+"_edited.srt";
 download({name,blob:new Blob([serializeSrt(importedCueRanges)],{type:"text/plain;charset=utf-8"})});
 status("Edited SRT exported.");
});
$("export-captions").addEventListener("click",()=>{
 if(!importedCaptions)return;
 download({name:(file?.name.replace(/\.[^.]+$/,"")||"audio")+"_captions.txt",blob:new Blob([importedCaptions],{type:"text/plain;charset=utf-8"})});
});
function parseTime(value){const s=value.trim();if(!s)return NaN;if(/^\d+(?:\.\d+)?$/.test(s))return Number(s);const m=s.match(/^(?:(\d+):)?([0-5]?\d)(?:\.(\d+))?$/);if(!m)return NaN;return Number(m[1]||0)*60+Number(m[2])+Number("0."+(m[3]||"0"))}
$("mute-manual").addEventListener("click",()=>{if(!audio)return;const start=parseTime($("mute-start").value),end=parseTime($("mute-end").value);if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>audio.duration||end<=start){status("Enter a valid mute range within the audio duration.");return}muted.push({start,end});muted.sort((a,b)=>a.start-b.start);$("mute-start").value="";$("mute-end").value="";drawRanges();drawWave();status("Muted "+fmt(start)+" to "+fmt(end)+".")});
function wavBlob(start,end){const rate=audio.sampleRate,from=Math.max(0,Math.floor(start*rate)),to=Math.min(audio.length,Math.floor(end*rate)),length=to-from,ch=audio.numberOfChannels;if(length<=0)throw Error("Selected region is empty.");const bytes=new ArrayBuffer(44+length*ch*2),v=new DataView(bytes),write=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};write(0,"RIFF");v.setUint32(4,36+length*ch*2,true);write(8,"WAVE");write(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);v.setUint32(24,rate,true);v.setUint32(28,rate*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);write(36,"data");v.setUint32(40,length*ch*2,true);
 const sources=Array.from({length:ch},(_,c)=>audio.getChannelData(c));let o=44;for(let i=0;i<length;i++){const t=(from+i)/rate;let silence=false;for(const m of muted){if(t>=m.start&&t<m.end){silence=true;break}}for(let c=0;c<ch;c++){let s=silence?0:sources[c][from+i];s=clamp(s,-1,1);v.setInt16(o,s<0?s*32768:s*32767,true);o+=2}}
 return new Blob([bytes],{type:"audio/wav"})}
function outputs(){if(!audio||!file)throw Error("Load an audio file first.");const base=(file.name.replace(/\.[^.]+$/,"")||"audio").replace(/[^\w.-]+/g,"_"),list=[{name:base+"_edited.wav",blob:wavBlob(0,audio.duration)}];const ranges=partRanges();for(let i=0;i<ranges.length;i++)list.push({name:base+"_part_"+String(i+1).padStart(2,"0")+".wav",blob:wavBlob(ranges[i].start,ranges[i].end)});return list}
function ttsWavBlob(start,end,targetRate=24000){
 const sourceRate=audio.sampleRate,from=Math.max(0,Math.floor(start*sourceRate)),to=Math.min(audio.length,Math.ceil(end*sourceRate));
 const length=Math.max(0,Math.ceil((end-start)*targetRate));if(!length)throw Error("Empty TTS segment.");
 const bytes=new ArrayBuffer(44+length*2),v=new DataView(bytes),write=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};
 write(0,"RIFF");v.setUint32(4,36+length*2,true);write(8,"WAVE");write(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,targetRate,true);v.setUint32(28,targetRate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);write(36,"data");v.setUint32(40,length*2,true);
 const channels=Array.from({length:audio.numberOfChannels},(_,c)=>audio.getChannelData(c));let offset=44;
 for(let i=0;i<length;i++){
  const absoluteTime=start+i/targetRate,sourcePos=absoluteTime*sourceRate,index=Math.floor(sourcePos),fraction=sourcePos-index;
  let sample=0;
  for(const channel of channels){
   const a=channel[Math.min(channel.length-1,Math.max(0,index))]||0,b=channel[Math.min(channel.length-1,Math.max(0,index+1))]||0;
   sample+=(a+(b-a)*fraction)/channels.length;
  }
  if(muted.some(m=>absoluteTime>=m.start&&absoluteTime<m.end))sample=0;
  sample=clamp(sample,-1,1);v.setInt16(offset,sample<0?sample*32768:sample*32767,true);offset+=2;
 }
 return new Blob([bytes],{type:"audio/wav"});
}
function csvCell(value){const s=String(value??"");return '"'+s.replace(/"/g,'""')+'"'}
async function buildTtsDataset(){
 if(!audio||!matchedRanges?.length)throw Error("Import an SRT file and click Split audio to match subtitles first.");
 const cues=matchedRanges;
 if(cues.some(x=>!String(x.text||"").trim()))throw Error("Every audio part needs its exact spoken text before exporting the TTS dataset.");
 const {zipSync,strToU8}=await import("https://esm.sh/fflate");
 const base=(file?.name.replace(/\.[^.]+$/,"")||"haitham").replace(/[^\w.-]+/g,"_");
 const speaker=($("speaker-id")?.value||"speaker_01").trim()||"speaker_01";
 const entries={},rows=[["file_name","text","speaker_id","start","end","duration","sample_rate","channels"]];
 for(let i=0;i<cues.length;i++){
  const cue=cues[i],name="audio/"+String(i+1).padStart(5,"0")+".wav";
  entries[name]=new Uint8Array(await ttsWavBlob(cue.start,cue.end,24000).arrayBuffer());
  rows.push([name,cue.text,speaker,cue.start.toFixed(3),cue.end.toFixed(3),(cue.end-cue.start).toFixed(3),24000,1]);
 }
 entries["metadata.csv"]=strToU8(rows.map(row=>row.map(csvCell).join(",")).join("\n")+"\n");
 entries["README.txt"]=strToU8("TTS speaker dataset\n\nAudio: 24 kHz, mono, PCM 16-bit WAV.\nmetadata.csv maps each recording to its exact transcript and timing.\nSpeaker ID: "+speaker+"\n\nReview every transcript against the recording before training. SRT timestamps are approximate segment boundaries, not word-level forced alignment.\nUse recordings only with the speaker's informed permission.\n");
 return {name:base+"_tts_dataset.zip",blob:new Blob([zipSync(entries,{level:6})],{type:"application/zip"})};
}
$("export-tts-dataset").addEventListener("click",async()=>{
 const btn=$("export-tts-dataset");if(btn.disabled)return;btn.disabled=true;
 try{const pack=await buildTtsDataset();download(pack);status("TTS dataset ZIP exported with "+matchedRanges.length+" audio/text pairs.");}
 catch(e){status("Could not export TTS dataset: "+(e.message||e));}
 finally{btn.disabled=!matchedRanges?.length;}
});
function download(item){const u=URL.createObjectURL(item.blob),a=document.createElement("a");a.href=u;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
$("export-edited").addEventListener("click",()=>{try{download(outputs()[0]);status("Edited WAV exported.")}catch(e){status(e.message)}});
$("export-parts").addEventListener("click",()=>{try{const all=outputs().slice(1);if(!all.length)throw Error("Add split points or load an SRT file first.");all.forEach((x,i)=>setTimeout(()=>download(x),i*350));status(all.length+" split WAV file(s) exported.")}catch(e){status(e.message)}});
$("upload-complete-tts-hf").addEventListener("click",async()=>{
 if(busy)return;
 const token=$("hf-token").value.trim(),repoName=$("hf-repo").value.trim(),folder=$("hf-folder").value.trim().split("/").filter(Boolean).join("/");
 const repoParts=repoName.split("/");
 if(!token||!repoName){status("Enter your Hugging Face token and Dataset repository ID.");return}
 if(repoParts.length!==2||repoParts.some(x=>!x.trim())){status("Repository ID must look like username/dataset-name.");return}
 if($("hf-type").value!=="dataset"){status("Choose Dataset as the repository type.");return}
 if(!audio||!file||!matchedRanges?.length){status("Load audio, import SRT, and split the audio before uploading.");return}
 await saveHfSettings();
 busy=true;
 const btn=$("upload-complete-tts-hf"),normalBtn=$("upload-hf");
 btn.disabled=true;normalBtn.disabled=true;
 $("upload-progress").classList.remove("hidden");$("upload-fill").style.width="0%";
 try{
  $("upload-detail").textContent="Building the TTS training package…";
  const pack=await buildTtsDataset(),all=outputs(),prefix=folder?folder+"/":"";
  const safeName=name=>name.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9_.-]+/g,"_")
  const files=[
   {path:prefix+"source/"+safeName(file.name),content:file},
   {path:prefix+"edited/"+all[0].name,content:all[0].blob},
   ...all.slice(1).map(x=>({path:prefix+"audio_parts/"+x.name,content:x.blob})),
   {path:prefix+"tts_dataset/"+pack.name,content:pack.blob},
   {path:prefix+"captions/edited-captions.srt",content:new Blob([serializeSrt(importedCueRanges)],{type:"text/plain;charset=utf-8"})}
  ];
  const {uploadFilesWithProgress}=await import("https://esm.sh/@huggingface/hub");
  const repo={type:"dataset",name:repoName};
  for await (const ev of await uploadFilesWithProgress({repo,accessToken:token,files,commitTitle:"Upload complete TTS speaker dataset",useWebWorkers:false})){
   const total=ev.total||0,loaded=ev.loaded||0,pct=total?Math.round(loaded/total*100):0;
   $("upload-fill").style.width=clamp(pct,0,99)+"%";
   $("upload-detail").textContent=ev.message||ev.type||"Uploading files to Hugging Face…";
  }
  $("upload-fill").style.width="100%";$("upload-detail").textContent="All files uploaded to "+repoName+".";
  status("Uploaded source audio, edited audio, split WAVs, edited SRT, and TTS dataset ZIP to Hugging Face.");
 }catch(e){
  $("upload-detail").textContent="Upload failed: "+(e.message||e);
  status("Hugging Face upload failed. Check the token, Dataset repository, and connection.");
 }finally{
  busy=false;normalBtn.disabled=false;btn.disabled=!matchedRanges?.length;
 }
});
$("upload-hf").addEventListener("click",async()=>{
 if(busy)return;const token=$("hf-token").value.trim(),repoName=$("hf-repo").value.trim(),type=$("hf-type").value,folder=$("hf-folder").value.trim().replace(/^\/+|\/+$/g,""),wantFull=$("upload-full").checked,wantParts=$("upload-parts").checked;
 if(!token||!repoName){status("Enter your Hugging Face token and repository ID.");return}if(!/^[^/\s]+\/[^/\s]+$/.test(repoName)){status("Repository ID must look like username/repository-name.");return}if(!wantFull&&!wantParts){status("Choose at least one export type.");return}if(wantParts&&!(matchedRanges?matchedRanges.length:splitPoints.length)){status("No split parts have been added.");return}
 await saveHfSettings();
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
$("mute-manual").disabled=true;
$("download-hf-audio").addEventListener("click",downloadHaithamAudioLibrary);
for(const id of ["hf-token","hf-repo","hf-type","hf-folder","speaker-id","upload-full","upload-parts"]){$(id).addEventListener("input",queueHfSettingsSave);$(id).addEventListener("change",()=>saveHfSettings().catch(e=>status("Could not save Hugging Face settings: "+(e.message||e))))}
drawWave();drawRanges();updateSelection();
(async()=>{await restoreHfSettings();await restoreLastAudio();await restoreLastSrt();await renderFileLibrary();if($("hf-token").value.trim())await downloadHaithamAudioLibrary();else $("hf-audio-download-status").textContent="Enter your Hugging Face read token to sync this private dataset."})();
