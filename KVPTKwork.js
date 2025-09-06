// KVPTKwork.js — переписан под Firebase (Auth + Firestore)
import { auth, db } from './firebase-init.js';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";

import {
  doc, setDoc, getDoc, collection, addDoc, getDocs, updateDoc, deleteDoc, query, orderBy
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";

// Constants
const ADMIN_CODE = "kvptk-2025";
const QUESTIONS_COL = "questions";
const USERS_COL = "users";
const RESULTS_COL = "results";
const META_COL = "meta";

// app state
let currentUser = null;
let questions = [];
let answers = {}; // index -> chosen option index (0-based)
let currentIndex = 0;
let timerInterval = null;
let remaining = 0;
let editingId = null; // firestore doc id when editing question

// UI helpers
const $ = id => document.getElementById(id);
function show(el){ el.classList.remove("hidden"); }
function hide(el){ el.classList.add("hidden"); }

// Utility: create an "email" from username (so Firebase Auth can be used)
function usernameToEmail(name){
  // we don't need real email addresses for auth here — append fake domain
  return `${name.replace(/\s+/g,'_').toLowerCase()}@kvptk.local`;
}

// Register user (uses username, group, password, optional admin code)
async function registerUser(){
  const name = $("reg-username").value.trim();
  const pass = $("reg-password").value.trim();
  const group = $("reg-group").value.trim();
  const code = $("reg-admin-code").value.trim();
  if(!name||!pass||!group){ alert("Заполните все поля!"); return; }
  try{
    const email = usernameToEmail(name);
    const userCred = await createUserWithEmailAndPassword(auth, email, pass);
    const uid = userCred.user.uid;
    const role = (code === ADMIN_CODE) ? "admin" : "student";
    await setDoc(doc(db, USERS_COL, uid), {
      name, group, role, createdAt: new Date().toISOString()
    });
    alert("Регистрация успешна. Теперь войдите.");
    showLogin();
  }catch(err){
    console.error(err);
    alert("Ошибка регистрации: " + err.message);
  }
}

// Login user
async function loginUser(){
  const name = $("login-username").value.trim();
  const pass = $("login-password").value.trim();
  if(!name||!pass){ alert("Заполните поля"); return; }
  try{
    const email = usernameToEmail(name);
    await signInWithEmailAndPassword(auth, email, pass);
    // onAuthStateChanged handler will take over
  }catch(err){
    console.error(err);
    alert("Ошибка входа: " + err.message);
  }
}

async function logoutUser(){
  try{
    await signOut(auth);
    location.reload();
  }catch(err){
    console.error(err);
    alert("Ошибка выхода: " + err.message);
  }
}

// onAuthStateChanged — load user document and switch UI
onAuthStateChanged(auth, async (user) => {
  if(user){
    try{
      const userSnap = await getDoc(doc(db, USERS_COL, user.uid));
      if(!userSnap.exists()){
        // if no user doc — sign out (safety)
        console.warn("Нет документа пользователя в Firestore, выходим");
        await signOut(auth);
        return;
      }
      currentUser = { uid: user.uid, ...(userSnap.data()) };
      onUserLoaded();
    }catch(err){
      console.error(err);
    }
  } else {
    currentUser = null;
    // show login by default
    showLogin();
  }
});

function showRegister(){ show($("register-section")); hide($("login-section")); }
function showLogin(){ show($("login-section")); hide($("register-section")); }

// When user is loaded — show admin or student UI
async function onUserLoaded(){
  hide($("login-section")); hide($("register-section"));
  if(currentUser.role === "admin"){
    show($("admin-section"));
    await renderQuestionsList();
    await renderResultsList();
    // load test time from meta doc
    try{
      const metaSnap = await getDoc(doc(db, META_COL, "config"));
      if(metaSnap.exists()){
        const data = metaSnap.data();
        if(data.test_time) $("test-time").value = data.test_time;
      }
    }catch(err){ console.error(err); }
    loadEditorOptions();
  } else {
    show($("test-section"));
    $("user-info").innerText = `${currentUser.name} (${currentUser.group})`;
    await startTestForStudent();
  }
}

// Editor helpers (admin)
function loadEditorOptions(){
  const optsList = $("opts-list");
  optsList.innerHTML = "";
  for(let i=0;i<4;i++){
    const div = document.createElement("div");
    div.innerHTML = `<input class="opt-input" placeholder="Вариант ${i+1}"> <button onclick="removeOption(this)">✖</button>`;
    optsList.appendChild(div);
  }
}

function addOption(){
  const optsList = $("opts-list");
  if(optsList.children.length >= 6){ alert("Максимум 6 вариантов"); return; }
  const div = document.createElement("div");
  div.innerHTML = `<input class="opt-input" placeholder="Вариант ${optsList.children.length+1}"> <button onclick="removeOption(this)">✖</button>`;
  optsList.appendChild(div);
}

function removeOption(btn){ btn.parentElement.remove(); }

function clearEditor(){
  editingId = null;
  $("q-text").value = "";
  $("q-image").value = "";
  $("q-correct").value = 1;
  $("q-shuffle").checked = false;
  loadEditorOptions();
}

async function saveQuestion(){
  const text = $("q-text").value.trim();
  const file = $("q-image").files[0];
  const opts = Array.from($("opts-list").querySelectorAll(".opt-input")).map(i=>i.value.trim()).filter(s=>s);
  const correct = parseInt($("q-correct").value,10)-1;
  const shuffle = $("q-shuffle").checked;
  if(!text && !file){ alert("Вопрос должен иметь текст или картинку"); return; }
  if(opts.length < 2 || opts.length > 6){ alert("Должно быть 2–6 вариантов"); return; }
  if(correct < 0 || correct >= opts.length){ alert("Укажите корректный правильный вариант"); return; }

  try{
    let imageData = null;
    if(file){
      imageData = await fileToDataUrl(file);
    }
    const payload = { text: text || null, image: imageData, options: opts, correct, shuffle, createdAt: new Date().toISOString() };

    if(editingId){
      await updateDoc(doc(db, QUESTIONS_COL, editingId), payload);
      alert("Вопрос обновлён");
    } else {
      const added = await addDoc(collection(db, QUESTIONS_COL), payload);
      // enforce cap of 50 by deleting oldest if necessary
      await enforceQuestionsCap();
      alert("Вопрос сохранён");
    }
    await renderQuestionsList();
    clearEditor();
  }catch(err){
    console.error(err);
    alert("Ошибка сохранения вопроса: " + err.message);
  }
}

async function enforceQuestionsCap(){
  // ensure max 50 questions
  const q = query(collection(db, QUESTIONS_COL), orderBy("createdAt"));
  const snaps = await getDocs(q);
  if(snaps.size <= 50) return;
  const extras = snaps.docs.slice(0, snaps.size - 50);
  for(const d of extras){
    await deleteDoc(doc(db, QUESTIONS_COL, d.id));
  }
}

async function renderQuestionsList(){
  const wrap = $("questions-list");
  wrap.innerHTML = "";
  const snaps = await getDocs(query(collection(db, QUESTIONS_COL), orderBy("createdAt")));
  if(snaps.empty){ wrap.innerHTML = "<div>Вопросов нет</div>"; return; }
  snaps.forEach((s, i) => {
    const q = s.data();
    const div = document.createElement("div");
    div.className = "question-item";
    const left = document.createElement("div");
    left.innerHTML = `<b>#${i+1}</b> ${q.text? q.text.substring(0,80) : "[картинка]"}<div style="font-size:12px;color:#666">${q.options.length} вариантов</div>`;
    const right = document.createElement("div");
    right.innerHTML = `<button onclick="editQuestion('${s.id}')">Редактировать</button> <button onclick="deleteQuestion('${s.id}')">Удалить</button>`;
    div.appendChild(left); div.appendChild(right);
    wrap.appendChild(div);
  });
  window.MathJax && MathJax.typesetPromise();
}

async function editQuestion(id){
  editingId = id;
  const s = await getDoc(doc(db, QUESTIONS_COL, id));
  if(!s.exists()){ alert("Вопрос не найден"); return; }
  const q = s.data();
  $("q-text").value = q.text || "";
  $("q-correct").value = (q.correct || 0) + 1;
  $("q-shuffle").checked = !!q.shuffle;
  const optsList = $("opts-list");
  optsList.innerHTML = "";
  q.options.forEach(opt=>{
    const div = document.createElement("div");
    div.innerHTML = `<input class="opt-input" value="${opt}"> <button onclick="removeOption(this)">✖</button>`;
    optsList.appendChild(div);
  });
  window.scrollTo({top:0,behavior:"smooth"});
}

async function deleteQuestion(id){
  if(!confirm("Удалить вопрос?")) return;
  try{
    await deleteDoc(doc(db, QUESTIONS_COL, id));
    await renderQuestionsList();
  }catch(err){
    console.error(err);
    alert("Ошибка удаления: " + err.message);
  }
}

function importQuestionsFromFile(){
  const f = $("import-q-file").files[0];
  if(!f){ alert("Выберите JSON файл"); return; }
  const reader = new FileReader();
  reader.onload = async e => {
    try{
      const data = JSON.parse(e.target.result);
      if(!Array.isArray(data)){ alert("Неверный формат JSON"); return; }
      if(data.length > 50 && !confirm("Файл содержит больше 50 вопросов — импортировать только первые 50?")) return;
      const toImport = data.slice(0,50);
      for(const q of toImport){
        // simple validation
        if(!q.options || q.options.length < 2) continue;
        await addDoc(collection(db, QUESTIONS_COL), {
          text: q.text || null,
          image: q.image || null,
          options: q.options,
          correct: q.correct || 0,
          shuffle: !!q.shuffle,
          createdAt: new Date().toISOString()
        });
      }
      alert("Импорт завершён");
      await enforceQuestionsCap();
      await renderQuestionsList();
    }catch(err){
      console.error(err);
      alert("Ошибка импорта: " + err.message);
    }
  };
  reader.readAsText(f);
}

async function exportQuestionsToFile(){
  const snaps = await getDocs(query(collection(db, QUESTIONS_COL), orderBy("createdAt")));
  const arr = snaps.docs.map(d => d.data());
  const blob = new Blob([JSON.stringify(arr, null, 2)], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "kvptk_questions.json";
  a.click();
}

async function clearAllQuestions(){
  if(!confirm("Удалить все вопросы?")) return;
  const snaps = await getDocs(collection(db, QUESTIONS_COL));
  for(const d of snaps.docs){
    await deleteDoc(doc(db, QUESTIONS_COL, d.id));
  }
  await renderQuestionsList();
}

// STUDENT FLOW
async function startTestForStudent(){
  answers = {};
  currentIndex = 0;
  // fetch questions
  const snaps = await getDocs(query(collection(db, QUESTIONS_COL), orderBy("createdAt")));
  questions = snaps.docs.map(s => ({ id: s.id, ...s.data() }));
  buildNav();
  renderQuestion(0);
  // load test time
  try{
    const metaSnap = await getDoc(doc(db, META_COL, "config"));
    remaining = parseInt((metaSnap.exists() && metaSnap.data().test_time) || 7200, 10);
  }catch(err){ remaining = 7200; }
  startTimer();
}

function renderQuestion(index){
  currentIndex = index;
  const q = questions[index];
  const qa = $("question-area");
  if(!q){ qa.innerHTML = "<div>Вопросов нет</div>"; return; }
  let html = `<div><h3>Вопрос ${index+1} из ${questions.length}</h3>`;
  if(q.text) html += `<div class="q-text">${q.text}</div>`;
  if(q.image) html += `<div><img src="${q.image}" style="max-width:100%;border-radius:8px;margin-top:8px"></div>`;
  html += `<div class="options">`;
  q.options.forEach((opt,i)=>{
    const chosen = answers[index] === i ? " (✓)" : "";
    html += `<button class="option-btn" onclick="chooseOption(${index},${i})">${opt}${chosen}</button>`;
  });
  html += `</div></div>`;
  qa.innerHTML = html;
  window.MathJax && MathJax.typesetPromise();
  highlightNavButton(index);
}

function chooseOption(qIndex, optIndex){
  answers[qIndex] = optIndex;
  buildNav();
  highlightNavButton(qIndex);
}

function buildNav(){
  const panel = $("nav-panel");
  panel.innerHTML = "";
  questions.forEach((q,i)=>{
    const btn = document.createElement("button");
    btn.innerText = i+1;
    btn.onclick = ()=>renderQuestion(i);
    if(answers[i] !== undefined) btn.classList.add("answered");
    panel.appendChild(btn);
  });
}

function highlightNavButton(i){
  const buttons = $("nav-panel").querySelectorAll("button");
  buttons.forEach((b,idx)=> b.classList.toggle("answered", answers[idx] !== undefined));
  if(buttons[i]) buttons[i].focus();
}

// timer
function startTimer(){
  updateTimerDisplay();
  if(timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(()=>{
    remaining--;
    updateTimerDisplay();
    if(remaining <= 0){ clearInterval(timerInterval); autoFinishTest(); }
  },1000);
}

function updateTimerDisplay(){
  const h = Math.floor(remaining/3600);
  const m = Math.floor((remaining%3600)/60);
  const s = remaining%60;
  $("timer").innerText = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

function finishTest(){
  if(!confirm("Завершить тест?")) return;
  saveAndShowResult(false);
}

function autoFinishTest(){
  alert("Время вышло — тест завершён автоматически");
  saveAndShowResult(true);
}

async function saveAndShowResult(autofinish){
  let correct = 0;
  questions.forEach((q,i)=>{ if(answers[i] !== undefined && answers[i] === q.correct) correct++; });
  const entry = { user: currentUser.name, group: currentUser.group, score: correct, total: questions.length, date: new Date().toISOString(), autofinish: !!autofinish };
  try{
    await addDoc(collection(db, RESULTS_COL), entry);
  }catch(err){ console.error(err); alert("Ошибка сохранения результата: " + err.message); }
  hide($("test-section")); show($("result-section"));
  $("result-text").innerText = `Правильных: ${correct} из ${questions.length}` + (autofinish ? " (автозавершение)" : "");
  await renderResultsList();
}

// ADMIN: render results
async function renderResultsList(){
  const wrap = $("results-list");
  const snaps = await getDocs(query(collection(db, RESULTS_COL), orderBy("date")));
  if(snaps.empty){ wrap.innerHTML = "<div>Нет результатов</div>"; return; }
  let html = "<table style='width:100%;border-collapse:collapse'><thead><tr><th>Пользователь</th><th>Группа</th><th>Правильных</th><th>Всего</th><th>Дата</th><th>Авто</th></tr></thead><tbody>";
  snaps.forEach(r=>{
    const data = r.data();
    html += `<tr><td>${data.user}</td><td>${data.group}</td><td>${data.score}</td><td>${data.total}</td><td>${new Date(data.date).toLocaleString()}</td><td>${data.autofinish? "Да":"Нет"}</td></tr>`;
  });
  html += "</tbody></table>";
  wrap.innerHTML = html;
}

async function clearResults(){
  if(!confirm("Очистить все результаты?")) return;
  const snaps = await getDocs(collection(db, RESULTS_COL));
  for(const d of snaps.docs) await deleteDoc(doc(db, RESULTS_COL, d.id));
  await renderResultsList();
}

// export results to xlsx (keeps previous XLSX usage)
async function exportResultsXLSX(){
  const snaps = await getDocs(query(collection(db, RESULTS_COL), orderBy("date")));
  const all = snaps.docs.map(d => d.data());
  if(all.length===0){ alert("Нет результатов для экспорта"); return; }
  const ws_data = [["Пользователь","Группа","Правильных","Всего","Дата","Авто"]];
  all.forEach(r=> ws_data.push([r.user,r.group,r.score,r.total,new Date(r.date).toLocaleString(), r.autofinish ? "Да":"Нет"]));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(ws_data);
  XLSX.utils.book_append_sheet(wb, ws, "Results");
  XLSX.writeFile(wb, "kvptk_results.xlsx");
}

async function saveTestTime(){ 
  const val = $("test-time").value;
  try{
    await setDoc(doc(db, META_COL, "config"), { test_time: parseInt(val,10) });
    alert("Время сохранено");
  }catch(err){ console.error(err); alert("Ошибка: " + err.message); }
}

// helper to convert file to dataURL
function fileToDataUrl(file){
  return new Promise((res, rej) => {
    const reader = new FileReader();
    reader.onload = e => res(e.target.result);
    reader.onerror = e => rej(e);
    reader.readAsDataURL(file);
  });
}

// init on load: show login or resume
window.onload = async ()=>{
  // attach some functions to window used by inline onclick handlers
  window.showRegister = showRegister;
  window.showLogin = showLogin;
  window.registerUser = registerUser;
  window.loginUser = loginUser;
  window.logoutUser = logoutUser;
  window.addOption = addOption;
  window.removeOption = removeOption;
  window.clearEditor = clearEditor;
  window.saveQuestion = saveQuestion;
  window.importQuestionsFromFile = importQuestionsFromFile;
  window.exportQuestionsToFile = exportQuestionsToFile;
  window.clearAllQuestions = clearAllQuestions;
  window.finishTest = finishTest;
  window.chooseOption = chooseOption;
  window.exportResultsXLSX = exportResultsXLSX;
  window.saveTestTime = saveTestTime;
  window.clearResults = clearResults;
  window.editQuestion = editQuestion;
  window.deleteQuestion = deleteQuestion;

  // If a user is already signed-in auth state will trigger onAuthStateChanged handler.
  // Otherwise show login.
  try{
    const user = auth.currentUser;
    if(!user) showLogin();
  }catch(err){
    console.error(err);
    showLogin();
  }
};
