import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, updateProfile
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  getFirestore, collection, doc, setDoc, addDoc, getDoc, getDocs,
  query, where, orderBy, serverTimestamp, updateDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const configured = firebaseConfig.apiKey !== "PASTE_YOUR_API_KEY" &&
                   firebaseConfig.projectId !== "PASTE_YOUR_PROJECT_ID";
let auth, db, currentUser = null, currentProfile = null;
let subjects = [], tests = [], activeTest = null, timerHandle = null, secondsLeft = 0;
let currentAnswers = {}, lastReview = [];

const show = (id) => $(id).classList.remove("hidden");
const hide = (id) => $(id).classList.add("hidden");
const escapeHTML = (s="") => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
function toast(msg, bad=false) {
  const el = $("#toast"); el.textContent = msg; el.className = `toast show${bad ? " bad" : ""}`;
  setTimeout(() => el.className = "toast", 3200);
}
function message(msg, bad=false) { $("#auth-message").textContent = msg; $("#auth-message").className = `message ${bad ? "error" : ""}`; }
function setConnection(ok, label) { $("#connection-state").innerHTML = `<i class="${ok ? "online" : "offline"}"></i>${label}`; }
function setView(view) {
  ["#auth-view","#dashboard-view","#exam-view","#result-view"].forEach(hide);
  show(`#${view}-view`);
  window.scrollTo({top:0,behavior:"smooth"});
}
function isTeacher() {
  return !!currentUser && firebaseConfig.teacherUid !== "PASTE_TEACHER_UID" &&
    currentUser.uid === firebaseConfig.teacherUid;
}

function initFirebase() {
  if (!configured) {
    setConnection(false, "Setup required");
    message("The website files are ready. Add your Firebase web configuration to firebase-config.js, then reload this page.");
    return;
  }
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app); db = getFirestore(app);
  setConnection(true, "Connected");
  onAuthStateChanged(auth, async user => {
    currentUser = user;
    if (!user) {
      currentProfile = null; hide("#logout-btn"); setView("auth"); return;
    }
    try {
      const snap = await getDoc(doc(db,"profiles",user.uid));
      currentProfile = snap.exists() ? snap.data() : {name:user.displayName || "Student",role:"student"};
      $("#welcome-title").textContent = `Welcome, ${currentProfile.name || user.displayName || "Student"}`;
      $("#welcome-subtitle").textContent = isTeacher() ? "Manage subjects, assessments and student progress." : "Choose a subject and keep learning.";
      $("#role-label").textContent = isTeacher() ? "TEACHER PORTAL" : "STUDENT PORTAL";
      $("#user-avatar").textContent = (currentProfile.name || "S").charAt(0).toUpperCase();
      isTeacher() ? show("#teacher-tools") : hide("#teacher-tools");
      show("#logout-btn"); setView("dashboard"); await loadDashboard();
    } catch (e) { toast(friendlyError(e), true); }
  });
}

function friendlyError(e) {
  const code = e?.code || "";
  const map = {
    "auth/invalid-credential":"Email or password is incorrect.",
    "auth/email-already-in-use":"An account already exists with this email.",
    "auth/weak-password":"Choose a password with at least 6 characters.",
    "auth/invalid-email":"Enter a valid email address.",
    "auth/network-request-failed":"Network error. Check your internet connection.",
    "permission-denied":"Access denied. Check the Firestore security rules setup."
  };
  return map[code] || e?.message || "Something went wrong. Please try again.";
}

$$("[data-auth-tab]").forEach(btn => btn.addEventListener("click", () => {
  $$("[data-auth-tab]").forEach(b=>b.classList.toggle("active",b===btn));
  btn.dataset.authTab === "login" ? (show("#login-panel"),hide("#register-panel")) : (hide("#login-panel"),show("#register-panel"));
  message("");
}));
$("#login-form").addEventListener("submit", async e => {
  e.preventDefault(); if (!auth) return message("Complete Firebase setup first.",true);
  const fd = new FormData(e.currentTarget);
  try { await signInWithEmailAndPassword(auth,fd.get("email"),fd.get("password")); e.currentTarget.reset(); }
  catch(err) { message(friendlyError(err),true); }
});
$("#register-form").addEventListener("submit", async e => {
  e.preventDefault(); if (!auth) return message("Complete Firebase setup first.",true);
  const fd = new FormData(e.currentTarget);
  try {
    const cred = await createUserWithEmailAndPassword(auth,fd.get("email"),fd.get("password"));
    await updateProfile(cred.user,{displayName:fd.get("name")});
    await setDoc(doc(db,"profiles",cred.user.uid),{name:fd.get("name"),email:fd.get("email"),role:"student",createdAt:serverTimestamp()});
    e.currentTarget.reset();
  } catch(err) { message(friendlyError(err),true); }
});
$("#logout-btn").addEventListener("click",()=>signOut(auth));
$("#year").textContent = new Date().getFullYear();

async function loadDashboard() {
  const [subSnap,testSnap] = await Promise.all([
    getDocs(query(collection(db,"subjects"),orderBy("name"))),
    isTeacher() ? getDocs(query(collection(db,"tests"),orderBy("createdAt","desc"))) :
      getDocs(query(collection(db,"tests"),where("published","==",true)))
  ]);
  subjects = subSnap.docs.map(d=>({id:d.id,...d.data()}));
  tests = testSnap.docs.map(d=>({id:d.id,...d.data()}));
  renderSubjects(); renderTests();
  if (isTeacher()) {
    $("#stat-subjects").textContent = subjects.length; $("#stat-tests").textContent = tests.length;
    $("#test-subject").innerHTML = subjects.length ? subjects.map(s=>`<option value="${s.id}">${escapeHTML(s.name)}</option>`).join("") : `<option value="">Add a subject first</option>`;
    renderSubjectAdmin(); await loadTeacherResults();
  }
  await loadMyResults();
}
function renderSubjects() {
  $("#student-subjects").innerHTML = `<button class="subject-chip active" data-filter="all">All subjects</button>` +
    subjects.map(s=>`<button class="subject-chip" data-filter="${s.id}">${escapeHTML(s.name)}</button>`).join("");
  $$(".subject-chip").forEach(b=>b.addEventListener("click",()=>{
    $$(".subject-chip").forEach(x=>x.classList.toggle("active",x===b));
    renderTests(b.dataset.filter);
  }));
}
function renderTests(filter="all") {
  const list = tests.filter(t=>filter==="all" || t.subjectId===filter);
  $("#tests-list").innerHTML = list.length ? list.map(t=>{
    const sub=subjects.find(s=>s.id===t.subjectId);
    return `<article class="test-card"><div class="test-card-top"><span class="test-icon">✚</span><span class="pill">${escapeHTML(sub?.name || "Medical")}</span></div><h3>${escapeHTML(t.title)}</h3><p>${escapeHTML(t.instructions || "Choose the one best answer for each question.")}</p><div class="test-meta"><span>◷ ${Number(t.duration)||20} min</span><span>☷ ${(t.questions||[]).length} MCQs</span></div><button class="btn btn-primary full start-test" data-id="${t.id}">Start test →</button>${isTeacher()?`<button class="text-button delete-test" data-id="${t.id}">Delete test</button>`:""}</article>`;
  }).join("") : `<div class="empty-state"><b>No tests available yet.</b><br>New tests will appear here when your teacher publishes them.</div>`;
  $$(".start-test").forEach(b=>b.addEventListener("click",()=>startTest(b.dataset.id)));
  $$(".delete-test").forEach(b=>b.addEventListener("click",()=>removeTest(b.dataset.id)));
}
function renderSubjectAdmin() {
  $("#subject-admin-list").innerHTML = subjects.map(s=>`<div class="mini-row"><span>${escapeHTML(s.name)}</span><button class="text-button delete-subject" data-id="${s.id}">Remove</button></div>`).join("") || `<p class="muted small">No subjects added yet.</p>`;
  $$(".delete-subject").forEach(b=>b.addEventListener("click",async()=>{if(confirm("Delete this subject? Existing tests will remain.")){await deleteDoc(doc(db,"subjects",b.dataset.id));toast("Subject removed.");await loadDashboard();}}));
}
$("#subject-form").addEventListener("submit",async e=>{
  e.preventDefault(); const fd=new FormData(e.currentTarget);
  try {await addDoc(collection(db,"subjects"),{name:fd.get("name").trim(),description:fd.get("description").trim(),createdAt:serverTimestamp()});e.currentTarget.reset();toast("Subject added.");await loadDashboard();}
  catch(err){toast(friendlyError(err),true);}
});

function addQuestionBlock() {
  const n = $("#question-builder").children.length + 1;
  const div=document.createElement("div"); div.className="question-block";
  div.innerHTML=`<div class="question-head"><b>Question ${n}</b><button type="button" class="text-button remove-question">Remove</button></div>
    <label>Question text<textarea class="q-text" rows="2" required placeholder="Enter your MCQ question"></textarea></label>
    <div class="option-grid">${["A","B","C","D"].map((x,i)=>`<label>Option ${x}<input class="q-option" required placeholder="Option ${x}"></label>`).join("")}</div>
    <label>Correct answer<select class="q-correct"><option value="0">Option A</option><option value="1">Option B</option><option value="2">Option C</option><option value="3">Option D</option></select></label>`;
  div.querySelector(".remove-question").addEventListener("click",()=>{div.remove();renumberQuestions();});
  $("#question-builder").append(div);
}
function renumberQuestions(){[...$("#question-builder").children].forEach((el,i)=>el.querySelector(".question-head b").textContent=`Question ${i+1}`);}
$("#add-question-btn").addEventListener("click",addQuestionBlock);
addQuestionBlock();

$("#test-form").addEventListener("submit",async e=>{
  e.preventDefault(); const fd=new FormData(e.currentTarget);
  const blocks=[...$("#question-builder").children];
  if(!blocks.length) return toast("Add at least one MCQ.",true);
  const questions=blocks.map(b=>({text:b.querySelector(".q-text").value.trim(),options:[...b.querySelectorAll(".q-option")].map(x=>x.value.trim())}));
  const answerKey=blocks.map(b=>Number(b.querySelector(".q-correct").value));
  if(questions.some(q=>!q.text||q.options.some(o=>!o))) return toast("Complete every question and option.",true);
  try {
    const testRef=await addDoc(collection(db,"tests"),{title:fd.get("title").trim(),subjectId:fd.get("subjectId"),duration:Number(fd.get("duration")),instructions:fd.get("instructions").trim(),questions,published:fd.get("published")==="on",createdBy:currentUser.uid,createdAt:serverTimestamp()});
    await setDoc(doc(db,"answerKeys",testRef.id),{answers:answerKey});
    e.currentTarget.reset(); $("#question-builder").innerHTML=""; addQuestionBlock(); toast("Test saved successfully."); await loadDashboard();
  } catch(err){toast(friendlyError(err),true);}
});

async function startTest(id) {
  activeTest=tests.find(t=>t.id===id); if(!activeTest)return;
  const existing=await getDoc(doc(db,"results",`${currentUser.uid}_${id}`));
  if(existing.exists()) return toast("You have already submitted this test.",true);
  currentAnswers={}; secondsLeft=(Number(activeTest.duration)||20)*60;
  $("#exam-title").textContent=activeTest.title;
  $("#exam-subject").textContent=subjects.find(s=>s.id===activeTest.subjectId)?.name || "MEDICAL";
  $("#exam-instructions").textContent=activeTest.instructions || "Select one best answer for each question.";
  $("#exam-questions").innerHTML=(activeTest.questions||[]).map((q,i)=>`<article class="exam-question"><div class="q-number">QUESTION ${String(i+1).padStart(2,"0")}</div><h3>${escapeHTML(q.text)}</h3><div class="answer-options">${q.options.map((o,j)=>`<label class="answer-option"><input type="radio" name="q${i}" value="${j}"><span class="option-letter">${"ABCD"[j]}</span><span>${escapeHTML(o)}</span></label>`).join("")}</div></article>`).join("");
  $$("#exam-questions input").forEach(inp=>inp.addEventListener("change",()=>{currentAnswers[inp.name]=Number(inp.value);updateAnswered();}));
  updateAnswered(); $("#submit-exam").disabled=false; setView("exam"); updateTimer();
  clearInterval(timerHandle); timerHandle=setInterval(()=>{secondsLeft--;updateTimer();if(secondsLeft<=0)submitExam(true);},1000);
}
function updateAnswered(){const total=activeTest?.questions?.length||0;$("#answered-count").textContent=`${Object.keys(currentAnswers).length} of ${total} answered`;}
function updateTimer(){const m=Math.floor(secondsLeft/60),s=secondsLeft%60;$("#timer").textContent=`${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;$("#timer").classList.toggle("urgent",secondsLeft<=60);}
$("#back-dashboard").addEventListener("click",()=>{if(confirm("Leave this test? Your answers will not be submitted.")){clearInterval(timerHandle);setView("dashboard");}});
$("#submit-exam").addEventListener("click",()=>submitExam(false));
async function submitExam(auto=false) {
  if(!activeTest)return;
  if(!auto&&!confirm("Submit your answers now? You cannot attempt this test again."))return;
  clearInterval(timerHandle);$("#submit-exam").disabled=true;
  try {
    // The answer key is released only after the attempt record is created.
    const resultRef=doc(db,"results",`${currentUser.uid}_${activeTest.id}`);
    await setDoc(resultRef,{uid:currentUser.uid,studentName:currentProfile.name||currentUser.displayName||"Student",studentEmail:currentUser.email,testId:activeTest.id,testTitle:activeTest.title,answers:currentAnswers,submitted:true,submittedAt:serverTimestamp()});
    const keySnap=await getDoc(doc(db,"answerKeys",activeTest.id));
    if(!keySnap.exists())throw new Error("Answer key is missing. Contact your teacher.");
    const key=keySnap.data().answers||[];
    let correct=0;
    const review=activeTest.questions.map((q,i)=>{const chosen=currentAnswers[i]??null;const ok=chosen===key[i];if(ok)correct++;return {text:q.text,options:q.options,chosen,correct:key[i],ok};});
    const total=review.length,score=total?Math.round(correct/total*100):0;
    await updateDoc(resultRef,{correct,total,score});
    lastReview=review;showResult(correct,total,score,review,auto);
  } catch(err){toast(friendlyError(err),true);$("#submit-exam").disabled=false;}
}
function showResult(correct,total,score,review,auto=false){
  $("#result-title").textContent=activeTest.title;$("#result-score").textContent=`${score}%`;
  $("#result-summary").textContent=auto?"Time ended. Your answers have been submitted.":"Your answers have been submitted successfully.";
  $("#correct-count").textContent=correct;$("#wrong-count").textContent=total-correct;$("#total-count").textContent=total;
  $("#answer-review").innerHTML=`<h3>Answer review</h3>`+review.map((r,i)=>`<div class="review-item"><b>${i+1}. ${escapeHTML(r.text)}</b><p class="${r.ok?"correct-text":"wrong-text"}">${r.ok?"Correct":`Your answer: ${r.chosen===null?"Not answered":escapeHTML(r.options[r.chosen])}`}</p><small>Correct answer: ${escapeHTML(r.options[r.correct])}</small></div>`).join("");
  setView("result");
}
$("#result-dashboard").addEventListener("click",async()=>{setView("dashboard");await loadDashboard();});
async function loadMyResults(){
  const snap=await getDocs(query(collection(db,"results"),where("uid","==",currentUser.uid)));
  const rows=snap.docs.map(d=>d.data()).filter(r=>typeof r.score==="number").sort((a,b)=>(b.submittedAt?.seconds||0)-(a.submittedAt?.seconds||0));
  $("#my-results").innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>Test</th><th>Score</th><th>Correct</th><th>Date</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${escapeHTML(r.testTitle)}</td><td><b>${r.score}%</b></td><td>${r.correct}/${r.total}</td><td>${r.submittedAt?.toDate?r.submittedAt.toDate().toLocaleDateString():"—"}</td></tr>`).join("")}</tbody></table></div>`:`<p class="muted">No completed tests yet. Your results will appear here.</p>`;
}
async function loadTeacherResults(){
  const snap=await getDocs(query(collection(db,"results"),orderBy("submittedAt","desc")));
  const rows=snap.docs.map(d=>d.data()).filter(r=>typeof r.score==="number");
  $("#stat-results").textContent=rows.length;
  $("#teacher-results").innerHTML=rows.length?`<table><thead><tr><th>Student</th><th>Test</th><th>Score</th><th>Submitted</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${escapeHTML(r.studentName)}<small>${escapeHTML(r.studentEmail)}</small></td><td>${escapeHTML(r.testTitle)}</td><td><b>${r.score}%</b></td><td>${r.submittedAt?.toDate?r.submittedAt.toDate().toLocaleString():"—"}</td></tr>`).join("")}</tbody></table>`:`<p class="muted">No submissions yet.</p>`;
}
$("#refresh-results").addEventListener("click",()=>loadTeacherResults().catch(e=>toast(friendlyError(e),true)));
async function removeTest(id){if(!confirm("Delete this test and its answer key?"))return;try{await deleteDoc(doc(db,"tests",id));await deleteDoc(doc(db,"answerKeys",id));toast("Test deleted.");await loadDashboard();}catch(e){toast(friendlyError(e),true);}}

$("#year").textContent = new Date().getFullYear();
initFirebase();
