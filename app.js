"use strict";

const STORAGE_KEY = "vocalPracticeLabV1";
const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const EXERCISES = [
  {id:"trill",name:"Lip trill",detail:"Gentle airflow · 5-note scale",instruction:"Keep the lips loose and let the air create the trill. Use an easy, medium-soft volume.",pattern:[0,2,4,5,7,5,4,2,0],seconds:60},
  {id:"hum",name:"Resonant hum",detail:"Easy onset · 1–3–5–3–1",instruction:"Hum with relaxed lips and notice vibration near the front of the face. Keep the jaw free.",pattern:[0,4,7,4,0],seconds:60},
  {id:"ng",name:"NG slide",detail:"Connection · octave slide",instruction:"Use the end of “sing” and glide smoothly. Do not increase pressure as the pitch rises.",pattern:[0,12,0],seconds:45},
  {id:"vowel",name:"Five-note vowels",detail:"Clarity · 5–4–3–2–1",instruction:"Sing “mum” or “noo” down the scale with a clear but unforced start to each note.",pattern:[7,5,4,2,0],seconds:75},
  {id:"siren",name:"Gentle siren",detail:"Range connection · free glide",instruction:"Glide on “woo” from low to high and back, staying inside your comfortable range.",pattern:[0,5,9,12,9,5,0],seconds:45}
];

const defaults = {profile:{type:"Baritone",low:"E2",high:"E4"},sessions:[],songSetups:[],lastSong:{speed:100,start:0,end:0,key:"",low:"",high:"",notes:""}};
let state = loadState();
let currentView = "home";
let audioContext = null;
let micStream = null;
let analyser = null;
let pitchFrame = null;
let warmupInterval = null;
let warmupElapsed = 0;
let patternTimers = [];
let currentExercise = EXERCISES[0];
let audioBuffer = null;
let songUrl = null;
let toastTimer = null;

const app = document.querySelector("#app");
const songAudio = document.querySelector("#songAudio");

function loadState(){try{return {...defaults,...JSON.parse(localStorage.getItem(STORAGE_KEY)||"{}")};}catch{return structuredClone(defaults)}}
function saveState(){localStorage.setItem(STORAGE_KEY,JSON.stringify(state));updateTodayBadge()}
function noteToMidi(note){const match=/^([A-G])([♯#b]?)(-?\d)$/.exec(note);if(!match)return 60;const base={C:0,D:2,E:4,F:5,G:7,A:9,B:11}[match[1]];const accidental=match[2]==="♯"||match[2]==="#"?1:match[2]==="b"?-1:0;return (Number(match[3])+1)*12+base+accidental}
function midiToNote(midi){return NOTE_NAMES[(midi%12+12)%12]+(Math.floor(midi/12)-1)}
function midiToFrequency(midi){return 440*Math.pow(2,(midi-69)/12)}
function allNotes(low=36,high=76){return Array.from({length:high-low+1},(_,i)=>midiToNote(i+low))}
function formatTime(seconds){const safe=Math.max(0,Number(seconds)||0);return `${Math.floor(safe/60)}:${String(Math.floor(safe%60)).padStart(2,"0")}`}
function todayKey(date=new Date()){return date.toISOString().slice(0,10)}
function todayMinutes(){return state.sessions.filter(s=>s.date===todayKey()).reduce((sum,s)=>sum+s.minutes,0)}
function totalMinutes(){return state.sessions.reduce((sum,s)=>sum+s.minutes,0)}
function escapeHtml(value){return String(value).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]))}
function toast(message){const node=document.querySelector("#toast");node.textContent=message;node.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.remove("show"),2600)}
function updateTodayBadge(){document.querySelector("#todayMinutes").textContent=todayMinutes()}
function addSession(type,minutes=1,detail=""){state.sessions.unshift({id:Date.now(),date:todayKey(),time:new Date().toISOString(),type,minutes:Math.max(1,Math.round(minutes)),detail});saveState()}

function render(view=currentView){stopMicrophone();stopWarmup(false);currentView=view;document.querySelectorAll(".nav-button").forEach(b=>b.classList.toggle("active",b.dataset.view===view));const template=document.querySelector(`#${view}Template`);app.replaceChildren(template.content.cloneNode(true));location.hash=view;wireCommon();({home:setupHome,pitch:setupPitch,warmups:setupWarmups,songs:setupSongs,progress:setupProgress}[view])();app.focus({preventScroll:true});window.scrollTo({top:0,behavior:"smooth"})}
function wireCommon(){document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>render(b.dataset.go)))}
document.querySelectorAll(".nav-button").forEach(b=>b.addEventListener("click",()=>render(b.dataset.view)));

function populateSelect(select,notes,value){select.innerHTML=notes.map(n=>`<option ${n===value?"selected":""}>${n}</option>`).join("")}
function setupHome(){document.querySelector("#profileType").textContent=state.profile.type;document.querySelector("#profileLow").textContent=state.profile.low;document.querySelector("#profileHigh").textContent=state.profile.high;document.querySelector("#statMinutes").textContent=`${todayMinutes()} min`;document.querySelector("#statSessions").textContent=state.sessions.length;document.querySelector("#statRange").textContent=`${state.profile.low}–${state.profile.high}`;document.querySelector("#editProfile").addEventListener("click",openProfile)}
function openProfile(){const dialog=document.querySelector("#profileDialog");document.querySelector("#voiceType").value=state.profile.type;populateSelect(document.querySelector("#rangeLow"),allNotes(28,64),state.profile.low);populateSelect(document.querySelector("#rangeHigh"),allNotes(40,81),state.profile.high);dialog.showModal()}
document.querySelector("#saveProfile").addEventListener("click",event=>{event.preventDefault();const low=document.querySelector("#rangeLow").value;const high=document.querySelector("#rangeHigh").value;if(noteToMidi(low)>=noteToMidi(high)){toast("Choose a highest note above the lowest note");return}state.profile={type:document.querySelector("#voiceType").value,low,high};saveState();document.querySelector("#profileDialog").close();if(currentView==="home")setupHome();toast("Voice profile saved")});

function ensureAudioContext(){if(!audioContext)audioContext=new (window.AudioContext||window.webkitAudioContext)();if(audioContext.state==="suspended")audioContext.resume();return audioContext}
function playTone(frequency,duration=.65,volume=.12){
  const context=ensureAudioContext();
  const now=context.currentTime;
  const release=Math.max(.8,duration*1.35);
  const master=context.createGain();
  const filter=context.createBiquadFilter();
  filter.type="lowpass";
  filter.frequency.setValueAtTime(Math.min(6200,frequency*14),now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(1500,frequency*5),now+release);
  master.gain.setValueAtTime(.0001,now);
  master.gain.exponentialRampToValueAtTime(volume,now+.008);
  master.gain.exponentialRampToValueAtTime(volume*.42,now+.12);
  master.gain.exponentialRampToValueAtTime(.0001,now+release);
  filter.connect(master).connect(context.destination);
  [
    {ratio:1,level:1,type:"triangle"},
    {ratio:2,level:.28,type:"sine"},
    {ratio:3,level:.12,type:"sine"},
    {ratio:4.01,level:.055,type:"sine"}
  ].forEach(partial=>{
    const oscillator=context.createOscillator();
    const partialGain=context.createGain();
    oscillator.type=partial.type;
    oscillator.frequency.setValueAtTime(frequency*partial.ratio,now);
    oscillator.detune.setValueAtTime(partial.ratio===1?-2:2,now);
    partialGain.gain.value=partial.level;
    oscillator.connect(partialGain).connect(filter);
    oscillator.start(now);
    oscillator.stop(now+release+.04);
  });
  const hammer=context.createOscillator();
  const hammerGain=context.createGain();
  hammer.type="square";
  hammer.frequency.setValueAtTime(Math.min(3000,frequency*8),now);
  hammerGain.gain.setValueAtTime(volume*.08,now);
  hammerGain.gain.exponentialRampToValueAtTime(.0001,now+.025);
  hammer.connect(hammerGain).connect(master);
  hammer.start(now);
  hammer.stop(now+.03);
}
function autoCorrelate(buffer,sampleRate){let rms=0;for(const sample of buffer)rms+=sample*sample;rms=Math.sqrt(rms/buffer.length);if(rms<.01)return -1;let start=0,end=buffer.length-1;const threshold=.2;for(let i=0;i<buffer.length/2;i++){if(Math.abs(buffer[i])<threshold){start=i;break}}for(let i=1;i<buffer.length/2;i++){if(Math.abs(buffer[buffer.length-i])<threshold){end=buffer.length-i;break}}const trimmed=buffer.slice(start,end);const correlations=new Array(trimmed.length).fill(0);for(let lag=0;lag<trimmed.length;lag++){for(let i=0;i<trimmed.length-lag;i++)correlations[lag]+=trimmed[i]*trimmed[i+lag]}let dip=0;while(correlations[dip]>correlations[dip+1])dip++;let peak=-1,peakIndex=-1;for(let i=dip;i<correlations.length;i++){if(correlations[i]>peak){peak=correlations[i];peakIndex=i}}if(peakIndex<=0)return -1;const x1=correlations[peakIndex-1]||correlations[peakIndex],x2=correlations[peakIndex],x3=correlations[peakIndex+1]||correlations[peakIndex];const adjustment=(x1-x3)/(2*(x1-2*x2+x3)||1);return sampleRate/(peakIndex+adjustment)}
function noteInfo(frequency){const midi=Math.round(69+12*Math.log2(frequency/440));const exact=69+12*Math.log2(frequency/440);return {midi,name:NOTE_NAMES[(midi%12+12)%12],octave:Math.floor(midi/12)-1,cents:Math.round((exact-midi)*100)}}

function setupPitch(){const notes=allNotes(Math.max(28,noteToMidi(state.profile.low)-3),Math.min(84,noteToMidi(state.profile.high)+5));populateSelect(document.querySelector("#targetNote"),notes,state.profile.high);document.querySelector("#toggleMic").addEventListener("click",()=>micStream?stopMicrophone():startMicrophone());document.querySelector("#playTarget").addEventListener("click",()=>{const note=document.querySelector("#targetNote").value;playTone(midiToFrequency(noteToMidi(note)),1);document.querySelector("#targetResult").innerHTML=`<strong>Listen for ${note}</strong><span>Now match it at an easy volume.</span>`})}
async function startMicrophone(){if(!navigator.mediaDevices?.getUserMedia){setMicMessage("Microphone needs HTTPS or localhost",true);return}try{const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});micStream=stream;const context=ensureAudioContext();analyser=context.createAnalyser();analyser.fftSize=2048;context.createMediaStreamSource(stream).connect(analyser);document.querySelector("#toggleMic").textContent="Stop microphone";document.querySelector("#micStatus").textContent="Listening… sing a steady note";analysePitch()}catch(error){setMicMessage(error.name==="NotAllowedError"?"Microphone permission was not allowed":"Microphone could not be started",true)}}
function setMicMessage(message,isError=false){const status=document.querySelector("#micStatus");if(status){status.textContent=message;status.style.color=isError?"var(--danger)":""}}
function stopMicrophone(){cancelAnimationFrame(pitchFrame);pitchFrame=null;if(micStream){micStream.getTracks().forEach(track=>track.stop());micStream=null}analyser=null;const button=document.querySelector("#toggleMic");if(button)button.textContent="Start microphone"}
function analysePitch(){if(!analyser||!audioContext)return;const buffer=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(buffer);const frequency=autoCorrelate(buffer,audioContext.sampleRate);if(frequency>55&&frequency<1400){const info=noteInfo(frequency);document.querySelector("#detectedNote").textContent=info.name;document.querySelector("#detectedOctave").textContent=info.octave;document.querySelector("#frequencyReadout").textContent=`${frequency.toFixed(1)} Hz`;document.querySelector("#centReadout").textContent=`${info.cents>0?"+":""}${info.cents} cents`;document.querySelector("#tunerNeedle").style.left=`${Math.max(0,Math.min(100,50+info.cents))}%`;const target=noteToMidi(document.querySelector("#targetNote").value);const distance=info.midi-target;const result=document.querySelector("#targetResult");result.innerHTML=Math.abs(distance)===0?`<strong>${Math.abs(info.cents)<=8?"You have it":"Right note—centre the pitch"}</strong><span>${info.cents<0?"A little flat":info.cents>0?"A little sharp":"In tune"}</span>`:`<strong>${distance<0?"Come up":"Come down"} ${Math.abs(distance)} semitone${Math.abs(distance)===1?"":"s"}</strong><span>You are singing ${info.name}${info.octave}.</span>`}else{document.querySelector("#frequencyReadout").textContent="Sing a steady note"}pitchFrame=requestAnimationFrame(analysePitch)}

function setupWarmups(){const list=document.querySelector("#exerciseList");list.innerHTML=EXERCISES.map((e,i)=>`<button class="exercise-option ${i===0?"active":""}" data-exercise="${e.id}"><strong>${e.name}</strong><span>${e.detail}</span></button>`).join("");list.addEventListener("click",e=>{const button=e.target.closest("[data-exercise]");if(!button)return;currentExercise=EXERCISES.find(x=>x.id===button.dataset.exercise);document.querySelectorAll(".exercise-option").forEach(x=>x.classList.toggle("active",x===button));updateExercise()});populateSelect(document.querySelector("#warmupRoot"),allNotes(noteToMidi(state.profile.low),Math.min(noteToMidi(state.profile.high),69)),state.profile.low);document.querySelector("#playPattern").addEventListener("click",playWarmupPattern);document.querySelector("#startWarmup").addEventListener("click",toggleWarmup);document.querySelector("#warmupRating").addEventListener("click",event=>{const rating=event.target.dataset.rating;if(!rating)return;addSession(currentExercise.name,Math.max(1,warmupElapsed/60),rating);document.querySelector("#warmupRating").classList.add("hidden");toast("Warm-up added to your progress")});updateExercise()}
function updateExercise(){document.querySelector("#warmupTitle").textContent=currentExercise.name;document.querySelector("#warmupInstructions").textContent=currentExercise.instruction;document.querySelector("#patternNotes").innerHTML=currentExercise.pattern.map((step,i)=>`<span data-pattern-index="${i}">${step===0?"1":step===2?"2":step===4?"3":step===5?"4":step===7?"5":step===9?"6":"8"}</span>`).join("");warmupElapsed=0;document.querySelector("#warmupTimer").textContent="00:00"}
function playWarmupPattern(){patternTimers.forEach(clearTimeout);const root=noteToMidi(document.querySelector("#warmupRoot").value);const bpm=Math.max(50,Math.min(140,Number(document.querySelector("#warmupTempo").value)||80));const beat=60000/bpm;currentExercise.pattern.forEach((step,index)=>{patternTimers.push(setTimeout(()=>{playTone(midiToFrequency(root+step),beat/1000*.72,.1);document.querySelectorAll("#patternNotes span").forEach((n,i)=>n.classList.toggle("active",i===index))},index*beat))});patternTimers.push(setTimeout(()=>document.querySelectorAll("#patternNotes span").forEach(n=>n.classList.remove("active")),currentExercise.pattern.length*beat))}
function toggleWarmup(){if(warmupInterval){stopWarmup(true);return}warmupElapsed=0;document.querySelector("#warmupRating").classList.add("hidden");document.querySelector("#startWarmup").textContent="Finish practice";playWarmupPattern();warmupInterval=setInterval(()=>{warmupElapsed++;document.querySelector("#warmupTimer").textContent=formatTime(warmupElapsed)},1000)}
function stopWarmup(showRating){if(warmupInterval){clearInterval(warmupInterval);warmupInterval=null}const button=document.querySelector("#startWarmup");if(button)button.textContent="Start practice";if(showRating&&document.querySelector("#warmupRating"))document.querySelector("#warmupRating").classList.remove("hidden")}

function setupSongs(){const fileInput=document.querySelector("#songFile");document.querySelector("#chooseSong").addEventListener("click",()=>fileInput.click());document.querySelector("#changeSong").addEventListener("click",()=>fileInput.click());fileInput.addEventListener("change",()=>fileInput.files[0]&&loadSong(fileInput.files[0]));const zone=document.querySelector("#uploadZone");["dragenter","dragover"].forEach(type=>zone.addEventListener(type,event=>{event.preventDefault();zone.classList.add("dragging")}));["dragleave","drop"].forEach(type=>zone.addEventListener(type,event=>{event.preventDefault();zone.classList.remove("dragging")}));zone.addEventListener("drop",event=>event.dataTransfer.files[0]&&loadSong(event.dataTransfer.files[0]));const last=state.lastSong;document.querySelector("#songSpeed").value=last.speed;document.querySelector("#loopStart").value=last.start;document.querySelector("#loopEnd").value=last.end;document.querySelector("#songKey").value=last.key;document.querySelector("#songLow").value=last.low;document.querySelector("#songHigh").value=last.high;document.querySelector("#songNotes").value=last.notes;document.querySelector("#speedDown").addEventListener("click",()=>setSpeed(Number(document.querySelector("#songSpeed").value)-1));document.querySelector("#speedUp").addEventListener("click",()=>setSpeed(Number(document.querySelector("#songSpeed").value)+1));document.querySelector("#songSpeed").addEventListener("change",event=>setSpeed(event.target.value));document.querySelector("#playSong").addEventListener("click",playSong);document.querySelector("#stopSong").addEventListener("click",()=>{songAudio.pause();songAudio.currentTime=Number(document.querySelector("#loopStart").value)||0});document.querySelector("#usePlayheadStart").addEventListener("click",()=>setLoopPoint("loopStart",songAudio.currentTime));document.querySelector("#usePlayheadEnd").addEventListener("click",()=>setLoopPoint("loopEnd",songAudio.currentTime));document.querySelector("#saveSongPractice").addEventListener("click",saveSongSetup);songAudio.ontimeupdate=updateSongPlayhead;document.querySelector("#waveform").addEventListener("click",seekWaveform);window.addEventListener("resize",drawWaveform,{once:true})}
async function loadSong(file){if(!file.type.startsWith("audio/")){toast("Choose an audio file");return}if(songUrl)URL.revokeObjectURL(songUrl);songUrl=URL.createObjectURL(file);songAudio.src=songUrl;document.querySelector("#songName").textContent=file.name;document.querySelector("#uploadZone").classList.add("hidden");document.querySelector("#songWorkspace").classList.remove("hidden");try{const data=await file.arrayBuffer();audioBuffer=await ensureAudioContext().decodeAudioData(data.slice(0));songAudio.onloadedmetadata=()=>{const savedEnd=Number(state.lastSong.end);document.querySelector("#loopEnd").value=savedEnd>0&&savedEnd<=songAudio.duration?savedEnd:songAudio.duration.toFixed(1);document.querySelector("#totalTime").textContent=formatTime(songAudio.duration);setSpeed(state.lastSong.speed);drawWaveform()}}catch{audioBuffer=null;toast("Audio loaded, but the waveform is unavailable in this browser")}}
function setSpeed(value){const speed=Math.max(30,Math.min(100,Math.round(Number(value)||100)));const input=document.querySelector("#songSpeed");if(input)input.value=speed;songAudio.playbackRate=speed/100}
function setLoopPoint(id,value){const input=document.querySelector(`#${id}`);input.value=Math.max(0,Math.min(songAudio.duration||value,value)).toFixed(1);drawWaveform()}
function playSong(){if(!songAudio.src){toast("Choose an audio file first");return}const start=Number(document.querySelector("#loopStart").value)||0;const end=Number(document.querySelector("#loopEnd").value)||songAudio.duration;if(songAudio.currentTime<start||songAudio.currentTime>=end-.05)songAudio.currentTime=start;songAudio.play()}
function updateSongPlayhead(){const current=document.querySelector("#currentTime");if(current)current.textContent=formatTime(songAudio.currentTime);const end=Number(document.querySelector("#loopEnd")?.value)||songAudio.duration;const start=Number(document.querySelector("#loopStart")?.value)||0;if(document.querySelector("#loopEnabled")?.checked&&songAudio.currentTime>=end){songAudio.currentTime=start;songAudio.play()}drawWaveform()}
function drawWaveform(){const canvas=document.querySelector("#waveform");if(!canvas||!audioBuffer)return;const ratio=window.devicePixelRatio||1;const width=canvas.clientWidth||700,height=canvas.clientHeight||180;canvas.width=width*ratio;canvas.height=height*ratio;const ctx=canvas.getContext("2d");ctx.scale(ratio,ratio);ctx.fillStyle="#09101b";ctx.fillRect(0,0,width,height);const duration=songAudio.duration||audioBuffer.duration;const start=(Number(document.querySelector("#loopStart").value)||0)/duration*width;const end=(Number(document.querySelector("#loopEnd").value)||duration)/duration*width;ctx.fillStyle="rgba(102,227,180,.13)";ctx.fillRect(start,0,Math.max(2,end-start),height);const data=audioBuffer.getChannelData(0),step=Math.ceil(data.length/width);ctx.strokeStyle="#79a8ff";ctx.lineWidth=1;ctx.beginPath();for(let x=0;x<width;x++){let min=1,max=-1;for(let i=0;i<step;i++){const sample=data[x*step+i]||0;if(sample<min)min=sample;if(sample>max)max=sample}ctx.moveTo(x,(1+min)*height/2);ctx.lineTo(x,(1+max)*height/2)}ctx.stroke();ctx.strokeStyle="#66e3b4";ctx.lineWidth=2;ctx.strokeRect(start,1,Math.max(2,end-start),height-2);ctx.strokeStyle="#fff";ctx.beginPath();ctx.moveTo(songAudio.currentTime/duration*width,0);ctx.lineTo(songAudio.currentTime/duration*width,height);ctx.stroke()}
function seekWaveform(event){if(!songAudio.duration)return;const rect=event.currentTarget.getBoundingClientRect();songAudio.currentTime=Math.max(0,Math.min(songAudio.duration,(event.clientX-rect.left)/rect.width*songAudio.duration));drawWaveform()}
function saveSongSetup(){const setup={name:document.querySelector("#songName")?.textContent||"Song practice",speed:Number(document.querySelector("#songSpeed").value),start:Number(document.querySelector("#loopStart").value),end:Number(document.querySelector("#loopEnd").value),key:document.querySelector("#songKey").value.trim(),low:document.querySelector("#songLow").value.trim(),high:document.querySelector("#songHigh").value.trim(),notes:document.querySelector("#songNotes").value.trim()};state.lastSong=setup;state.songSetups.unshift({...setup,id:Date.now(),date:todayKey()});state.songSetups=state.songSetups.slice(0,30);addSession("Song practice",1,setup.name);toast("Practice setup saved")}

function setupProgress(){document.querySelector("#totalPractice").textContent=`${totalMinutes()} min`;document.querySelector("#totalSessions").textContent=state.sessions.length;document.querySelector("#progressRange").textContent=`${state.profile.low}–${state.profile.high}`;const list=document.querySelector("#historyList");list.innerHTML=state.sessions.length?state.sessions.slice(0,40).map(s=>`<div class="history-item"><time>${new Date(s.time).toLocaleDateString(undefined,{month:"short",day:"numeric"})}</time><div><strong>${escapeHtml(s.type)}</strong>${s.detail?`<span> · ${escapeHtml(s.detail)}</span>`:""}</div><b>${s.minutes} min</b></div>`).join(""):`<div class="history-empty">No sessions yet. Finish a warm-up or log your first practice.</div>`;document.querySelector("#logSession").addEventListener("click",()=>{const minutes=Number(prompt("How many minutes did you practise?","10"));if(!Number.isFinite(minutes)||minutes<=0)return;addSession("Vocal practice",minutes,"Manual entry");render("progress");toast("Practice logged")});document.querySelector("#clearHistory").addEventListener("click",()=>{if(!confirm("Clear all practice history? Your profile and song notes will stay."))return;state.sessions=[];saveState();render("progress")});document.querySelector("#exportData").addEventListener("click",exportData);document.querySelector("#importData").addEventListener("click",()=>document.querySelector("#importFile").click());document.querySelector("#importFile").addEventListener("change",importData)}
function exportData(){const blob=new Blob([JSON.stringify(state,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const anchor=document.createElement("a");anchor.href=url;anchor.download=`vocal-practice-lab-${todayKey()}.json`;anchor.click();URL.revokeObjectURL(url)}
async function importData(event){try{const imported=JSON.parse(await event.target.files[0].text());if(!imported.profile||!Array.isArray(imported.sessions))throw new Error();state={...defaults,...imported};saveState();setupProgress();toast("Practice data imported")}catch{toast("That file is not a Vocal Practice Lab backup")}}

window.addEventListener("hashchange",()=>{const view=location.hash.slice(1);if(["home","pitch","warmups","songs","progress"].includes(view)&&view!==currentView)render(view)});
window.addEventListener("beforeunload",()=>{stopMicrophone();if(songUrl)URL.revokeObjectURL(songUrl)});
if("serviceWorker" in navigator&&location.protocol.startsWith("http"))navigator.serviceWorker.register("service-worker.js").catch(()=>{});
window.VocalLabTest={autoCorrelate,noteInfo,noteToMidi,midiToFrequency};
updateTodayBadge();
render(["home","pitch","warmups","songs","progress"].includes(location.hash.slice(1))?location.hash.slice(1):"home");
