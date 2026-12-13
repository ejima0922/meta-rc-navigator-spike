"use strict";
/* 同席モード試作（段階1・骨格）。本番LPには接続しない。 */
const $ = (id) => document.getElementById(id);

const STAGE_LABELS = ["準備","開始","住所","気持ち","ラボ","プラン","約束","終わり"];
const state = {
  stage: 0,
  route: "invest",
  address: "",
  addressConfirmed: false,
  email: "",
  paused: false,
  ended: false,
  no4Count: 0,
  log: []
};
function logEvent(text){
  const t = new Date();
  const hh = String(t.getHours()).padStart(2,"0"), mm = String(t.getMinutes()).padStart(2,"0");
  state.log.push(hh + ":" + mm + " " + text);
}

/* ---------- 進行表示 ---------- */
function renderProgress(){
  const wrap = $("progress");
  wrap.innerHTML = "";
  STAGE_LABELS.forEach((label, i) => {
    const s = document.createElement("span");
    s.className = "step";
    s.textContent = label;
    if (i === state.stage) s.classList.add("now");
    else if (i < state.stage) s.classList.add("done");
    if (state.route === "custom" && i === 4) s.classList.add("skip");
    wrap.appendChild(s);
  });
}
function showStage(n){
  state.stage = n;
  document.querySelectorAll(".stage").forEach((el) => { el.hidden = true; });
  const target = n === -1 ? $("stage-end") : $("stage-" + n);
  if (target) target.hidden = false;
  renderProgress();
}

/* ---------- 読み上げ（文単位・マーク連動） ---------- */
let currentAudio = null;
let narrationToken = 0;
function playLines(containerId, lines, onDone){
  const container = $(containerId);
  container.innerHTML = "";
  const spans = lines.map((line) => {
    const span = document.createElement("span");
    span.className = "line";
    span.textContent = line.show;
    container.appendChild(span);
    container.appendChild(document.createElement("br"));
    return span;
  });
  const token = ++narrationToken;
  let idx = 0;
  const next = () => {
    if (token !== narrationToken || state.ended) return;
    if (state.paused) { setTimeout(next, 400); return; }
    if (idx >= lines.length) { if (onDone) onDone(); return; }
    spans.forEach((s, j) => {
      s.classList.toggle("now", j === idx);
      s.classList.toggle("done", j < idx);
    });
    const audio = new Audio(lines[idx].src);
    currentAudio = audio;
    audio.addEventListener("ended", () => { idx++; next(); });
    audio.addEventListener("error", () => { idx++; next(); });
    audio.play().catch(() => { idx++; setTimeout(next, 600); });
  };
  next();
}
function stopNarration(){
  narrationToken++;
  if (currentAudio) { try { currentAudio.pause(); } catch(e){} currentAudio = null; }
}

/* ---------- 音声認識（骨格：パルスの再生中は聞かない） ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
let recog = null;
let recogMode = null; /* "address" | "confirm" | "command" */
let recogWanted = false;
let recogCallbacks = {};
function startListening(mode, callbacks){
  recogMode = mode;
  recogCallbacks = callbacks || {};
  recogWanted = true;
  if (!SR) { if (recogCallbacks.onUnsupported) recogCallbacks.onUnsupported(); return; }
  if (recog) return;
  try {
    recog = new SR();
    recog.lang = "ja-JP";
    recog.continuous = true;
    recog.interimResults = false;
    recog.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) handleHeard(ev.results[i][0].transcript.trim());
      }
    };
    recog.onend = () => {
      recog = null;
      if (recogWanted && !state.paused && !state.ended) {
        setTimeout(() => { if (recogWanted && !recog) startListening(recogMode, recogCallbacks); }, 350);
      }
    };
    recog.onerror = () => {};
    recog.start();
  } catch(e) { recog = null; }
}
function stopListening(){
  recogWanted = false;
  if (recog) { try { recog.stop(); } catch(e){} }
}
function handleHeard(text){
  if (!text || state.ended) return;
  if (/ちょっと待って|待って/.test(text)) { pauseAll(); return; }
  if (/やめる|終了/.test(text)) { endSession(); return; }
  if (state.paused && /再開|続けて|つづけて/.test(text)) { resumeAll(); return; }
  if (state.paused) return;
  if (recogMode === "address" && recogCallbacks.onAddress) recogCallbacks.onAddress(text);
  else if (recogMode === "confirm" && recogCallbacks.onConfirm) {
    if (/はい|いいです|お願いします/.test(text)) recogCallbacks.onConfirm(true);
    else if (/いいえ|違う|ちがう/.test(text)) recogCallbacks.onConfirm(false);
  }
}

/* ---------- 一時停止・再開・終了（設計書3節） ---------- */
function pauseAll(){
  if (state.paused || state.ended) return;
  state.paused = true;
  if (currentAudio) { try { currentAudio.pause(); } catch(e){} }
  stopListening();
  $("pause-note").hidden = false;
  $("btn-pause").disabled = true;
  $("btn-resume").disabled = false;
  logEvent("一時停止");
  const ack = new Audio("audio/s_pause.mp3");
  ack.play().catch(() => {});
}
function resumeAll(){
  if (!state.paused || state.ended) return;
  state.paused = false;
  $("pause-note").hidden = true;
  $("btn-pause").disabled = false;
  $("btn-resume").disabled = true;
  if (currentAudio) currentAudio.play().catch(() => {});
  logEvent("再開");
}
function endSession(){
  if (state.ended) return;
  state.ended = true;
  stopNarration();
  stopListening();
  logEvent("終了");
  showStage(-1);
}
$("btn-pause").addEventListener("click", pauseAll);
$("btn-resume").addEventListener("click", resumeAll);
$("btn-end").addEventListener("click", endSession);

/* ---------- 段0 準備 ---------- */
$("btn-to-stage1").addEventListener("click", () => {
  state.route = $("prep-route").value;
  const pre = $("prep-address").value.trim();
  if (pre) state.address = pre;
  logEvent("同席モード開始（ルート：" + (state.route === "invest" ? "投資" : "注文住宅") + "）");
  showStage(1);
});

/* ---------- 段1 セットと開始 ---------- */
$("btn-start").addEventListener("click", () => {
  logEvent("開始ボタン（営業マンの合図）");
  showStage(2);
  startStage2();
});

/* ---------- 段2 あいさつと住所 ---------- */
let addressAttempts = 0;
function startStage2(){
  stopListening();
  playLines("narration-2", [
    { show: "本日は、ありがとうございます。メタRCパルスの、パルスです。", src: "audio/s2_1.mp3" },
    { show: "今日は30分で、土地のことと、数字の見方だけに絞って、お話しします。", src: "audio/s2_2.mp3" },
    { show: "まず、土地の住所を教えてください。", src: "audio/s2_3.mp3" }
  ], () => {
    if (state.address) confirmAddress(state.address);
    else listenAddress();
  });
}
function listenAddress(){
  $("address-status").textContent = "住所をお話しください（聞いています）…";
  armAddressTimer();
  startListening("address", {
    onAddress: (text) => { clearTimeout(addressTimer); stopListening(); confirmAddress(text); },
    onUnsupported: () => { clearTimeout(addressTimer); showAddressInput("この環境では声の聞き取りが使えないため、入力欄を表示します。"); }
  });
}
function confirmAddress(candidate){
  state.address = candidate;
  const heard = $("address-heard");
  heard.hidden = false;
  heard.textContent = candidate + "　で、よろしいですか。「はい」か「いいえ」でお答えください。";
  $("address-status").textContent = "住所の確認中です…";
  startListening("confirm", {
    onConfirm: (ok) => {
      stopListening();
      if (ok) finishAddress();
      else { addressAttempts++; showAddressInput("別の住所を、入力で教えてください。"); }
    },
    onUnsupported: () => showAddressInput("確認のため、入力欄の住所で進めてください。")
  });
}
function finishAddress(){
  state.addressConfirmed = true;
  logEvent("住所を確認：" + state.address);
  $("address-status").textContent = "住所を確認しました。";
  playLines("narration-2", [
    { show: "ありがとうございます。その住所で、計算の準備をします。", src: "audio/s2_4.mp3" }
  ], () => { showStage(3); });
}
function addressFailed(){
  addressAttempts++;
  if (addressAttempts >= 2) {
    playLines("narration-2", [
      { show: "画面の欄に、住所をご入力ください。", src: "audio/s2_input.mp3" }
    ], null);
    showAddressInput("2回聞き取れなかったため、入力欄を表示します。");
  } else {
    playLines("narration-2", [
      { show: "すみません、うまく聞き取れませんでした。もう一度、ゆっくりお願いします。", src: "audio/s2_retry.mp3" }
    ], () => listenAddress());
  }
}
function showAddressInput(reason){
  clearTimeout(addressTimer);
  stopListening();
  $("address-status").textContent = reason || "";
  const zone = $("address-input-zone");
  zone.hidden = false;
  if (state.address) $("address-input").value = state.address;
  $("btn-address-voice").hidden = false;
}
$("btn-address-submit").addEventListener("click", () => {
  const v = $("address-input").value.trim();
  if (!v) {
    /* m43と同じ関門：住所がなければ進めない */
    $("address-gate-note").hidden = false;
    $("address-status").textContent = "住所が確認できていません。";
    return;
  }
  $("address-gate-note").hidden = true;
  $("address-input-zone").hidden = true;
  state.address = v;
  finishAddress();
});
$("btn-address-voice").addEventListener("click", () => {
  $("address-input-zone").hidden = true;
  addressAttempts = 0;
  listenAddress();
});
/* 聞き取りの失敗（無音のまま一定時間）は、失敗として扱う */
let addressTimer = null;
function armAddressTimer(){
  clearTimeout(addressTimer);
  addressTimer = setTimeout(() => {
    if (state.stage === 2 && recogMode === "address" && !state.addressConfirmed) {
      stopListening();
      addressFailed();
    }
  }, 20000);
}

/* ---------- 段3 No.4相当（プレースホルダ） ---------- */
$("btn-no4-talk").addEventListener("click", () => {
  state.no4Count++;
  $("no4-count").textContent = "話した回数：" + state.no4Count + "回（試作用の仮操作で数えます）";
  logEvent("No.4仮操作：" + state.no4Count + "回目");
  if (state.no4Count >= 3) {
    $("slide-hint").hidden = false;
    $("no4-next-note").hidden = false;
  }
});
function advanceFromStage3(){
  if (state.stage !== 3 || state.no4Count < 3) return;
  if (state.route === "custom") { showStage(5); startStage5(); }
  else { showStage(4); startStage4(); }
}
let touchStartY = null;
document.addEventListener("touchstart", (e) => { touchStartY = e.touches[0].clientY; }, { passive: true });
document.addEventListener("touchend", (e) => {
  if (touchStartY === null) return;
  const dy = touchStartY - e.changedTouches[0].clientY;
  touchStartY = null;
  if (dy > 60) advanceFromStage3();
}, { passive: true });
document.addEventListener("wheel", () => { advanceFromStage3(); }, { passive: true });
document.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") advanceFromStage3(); });

/* ---------- 段4 地下ラボ説明（投資ルートのみ） ---------- */
function startStage4(){
  playLines("narration-4", [
    { show: "次に、地下のミュージックラボについて、ご説明します。", src: "audio/s4_1.mp3" },
    { show: "地下のラボは、防音の音楽室です。賃貸のお部屋と合わせて、収入の柱になります。", src: "audio/s4_2.mp3" }
  ], () => { setTimeout(() => { if (state.stage === 4) { showStage(5); startStage5(); } }, 2500); });
}

/* ---------- 段5 3つのプラン ---------- */
function startStage5(){
  playLines("narration-5", [
    { show: "3つのプランをご用意しました。", src: "audio/s5_1.mp3" },
    { show: "数字と、外観の絵で、1つずつご説明します。", src: "audio/s5_2.mp3" }
  ], null);
}
$("btn-to-stage6").addEventListener("click", () => { showStage(6); startStage6(); });

/* ---------- 段6 メール登録の約束 ---------- */
function startStage6(){
  playLines("narration-6", [
    { show: "今日の内容は、メールでお送りします。", src: "audio/s6_1.mp3" },
    { show: "よろしければ、メールアドレスを入れて、約束のボタンを押してください。", src: "audio/s6_2.mp3" }
  ], null);
}
$("email-input").addEventListener("input", () => {
  const v = $("email-input").value.trim();
  $("btn-promise").disabled = !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
});
$("btn-promise").addEventListener("click", () => {
  state.email = $("email-input").value.trim();
  logEvent("約束ボタン（お客様ご自身）。送信は試作のため行わない");
  showStage(7);
  startStage7();
});

/* ---------- 段7 締めと引き継ぎ ---------- */
function startStage7(){
  playLines("narration-7", [
    { show: "ありがとうございました。", src: "audio/s7_1.mp3" },
    { show: "営業マンの相棒AI。メタRCパルス。", src: "audio/s7_2.mp3" }
  ], null);
  const lines = state.log.slice();
  lines.push("住所：" + (state.address || "未確認"));
  lines.push("メール：" + (state.email ? "入力あり（試作のため未送信）" : "未入力"));
  $("handoff-summary").innerText = lines.join("\n");
}

/* ---------- 最初に戻る（試作用） ---------- */
function resetAll(){
  stopNarration(); stopListening();
  state.stage = 0; state.address = ""; state.addressConfirmed = false;
  state.email = ""; state.paused = false; state.ended = false;
  state.no4Count = 0; state.log = []; addressAttempts = 0;
  $("pause-note").hidden = true;
  $("btn-pause").disabled = false; $("btn-resume").disabled = true;
  $("no4-count").textContent = "話した回数：0回（試作用の仮操作で数えます）";
  $("slide-hint").hidden = true; $("no4-next-note").hidden = true;
  $("address-heard").hidden = true; $("address-input-zone").hidden = true;
  showStage(0);
}
$("btn-restart").addEventListener("click", resetAll);
$("btn-end-restart").addEventListener("click", resetAll);

renderProgress();
