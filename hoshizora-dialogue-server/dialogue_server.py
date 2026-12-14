# -*- coding: utf-8 -*-
"""
星空メタバースラボ 案内人「パルス」対話サーバー

Cluster Creator Kit の外部通信（callExternal）公式プロトコルに準拠する。
  Cluster → 本サーバー : POST {"request": "<JSON文字列>"}
  本サーバー → Cluster : {"verify": "<Verify Token>", "response": "<JSON文字列>"}

5秒タイムアウト対策として start/poll 方式を採る（公式ドキュメント推奨の分割方式）。
  start: {action:"start", channel, stage, userId, displayName, text} -> {jobId}
  poll : {action:"poll", jobId} -> {status:"pending"} | {status:"done", reply:{...}}
  reply: {text, voiceKey, nextStage, actions[], followUp}

環境変数:
  CLUSTER_VERIFY_TOKEN  … CCKで発行した Verify Token（必須。未設定時は起動しない）
  PORT                  … 待受ポート（既定 8080）
  GUIDE_LLM_ENDPOINT    … 任意。OpenAI互換 chat/completions のURL（未設定時はルール応答）
  GUIDE_LLM_API_KEY     … 任意。LLMのAPIキー
  GUIDE_LLM_MODEL       … 任意。LLMのモデル名（既定 gpt-4o-mini）

個人情報の扱い（DESIGN.md §4-3）:
  ログには段階と件数だけを残し、入力本文は記録しない。
"""
import json
import os
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERIFY_TOKEN = os.environ.get("CLUSTER_VERIFY_TOKEN", "")
PORT = int(os.environ.get("PORT", "8080"))
LLM_ENDPOINT = os.environ.get("GUIDE_LLM_ENDPOINT", "")
LLM_API_KEY = os.environ.get("GUIDE_LLM_API_KEY", "")
LLM_MODEL = os.environ.get("GUIDE_LLM_MODEL", "gpt-4o-mini")

JOBS = {}
JOBS_LOCK = threading.Lock()
JOB_TTL = 300  # 秒

SYSTEM_PROMPT = (
    "あなたは星空メタバースラボの案内人「パルス」です。秘書のように、襟を正した、"
    "きちっとした丁寧な日本語で答えてください。子供のような明るい声で読み上げられるため、"
    "1文は短く、全体で3文以内にしてください。名乗りは「私はパルスです」とし、"
    "「AIパルス」とは言わないでください。金額・価格・納期・日程はその場で約束せず、"
    "「持ち帰って、正式にご回答いたします」と答えてください。"
    "住所など個人的なお話になりそうな時は、ドームでのお話を提案してください。"
    "相手の表示名が分かっている時は、文の初めで名前を呼んでください。"
)

# 段階ボイスのキー（FixWorld20261212 で設置したギミック音声と同一）
VOICE = {
    "welcome": "welcome",
    "soudan": "stage_soudan",
    "shoudan": "stage_shoudan",
    "kounyuu": "stage_kounyuu",
    "dome_ask": "dome_ask",
    "dome_guide": "dome_guide",
    "dome_inside": "dome_inside",
    "trial": "trial_0",
}

PERSONAL_WORDS = ["住所", "個人", "二人だけ", "2人だけ", "静か", "内緒", "秘密", "個人的"]
CONSENT_WORDS = ["はい", "お願い", "いいです", "大丈夫", "行きま", "どうぞ", "おねがい"]
SEATED_WORDS = ["座っ", "着い", "着き", "着席", "中に入", "ドームに着", "ついた", "着いた", "到着", "着きました"]


def contains(text, words):
    return any(w in text for w in words)


def rule_reply(stage, name, text):
    """ルール応答。戻り値: reply dict"""
    who = (name + "さん、") if name else ""
    t = text or ""

    # ドーム誘導への承諾
    if stage == "dome_invited" and contains(t, CONSENT_WORDS):
        return {
            "text": who + "ありがとうございます。それでは、ドームへご案内いたします。"
                          "光の道が出ますので、道なりにお進みください。",
            "voiceKey": VOICE["dome_guide"],
            "nextStage": "dome_guiding",
            "actions": ["dome_path_on"],
            "followUp": "text",
        }
    if stage == "dome_invited":
        return {
            "text": who + "承知いたしました。ご無理のない範囲で大丈夫です。"
                          "このままこちらでお話を続けましょう。",
            "voiceKey": None,
            "nextStage": "soudan",
            "actions": [],
            "followUp": "text",
        }
    # ドームへ移動後の着席
    if stage == "dome_guiding" and contains(t, SEATED_WORDS):
        return {
            "text": who + "お席へどうぞ。こちらでは、住所など個人的なお話も、"
                          "安心してお聞かせいただけます。",
            "voiceKey": VOICE["dome_inside"],
            "nextStage": "dome_inside",
            "actions": ["dome_path_off"],
            "followUp": "text",
        }
    if stage == "dome_guiding":
        return {
            "text": who + "光の道の先がドームです。お着きになりましたら、"
                          "「着きました」とお聞かせください。",
            "voiceKey": None,
            "nextStage": "dome_guiding",
            "actions": ["dome_path_on"],
            "followUp": "text",
        }
    # 個人的な話題 -> ドームへお誘い（承諾を得る形）
    if contains(t, PERSONAL_WORDS) and stage not in ("dome_inside",):
        return {
            "text": who + "お話が、少し個人的な内容になってまいりました。"
                          "よろしければ、ドームの方でお話ししませんか。"
                          "あちらは、二人だけで静かにお話しいただける場所です。",
            "voiceKey": VOICE["dome_ask"],
            "nextStage": "dome_invited",
            "actions": [],
            "followUp": "text",
        }
    # 段階キーワード
    if "商談" in t:
        return {
            "text": who + "商談の進め方をご説明いたします。金額と日程は、"
                          "持ち帰って正式にご回答いたしますので、ご安心ください。",
            "voiceKey": VOICE["shoudan"],
            "nextStage": "shoudan",
            "actions": [],
            "followUp": "text",
        }
    if "購入" in t or "買いたい" in t or "サポーター" in t:
        return {
            "text": who + "ご購入の入口へご案内いたします。"
                          "入口のサポート箱からお進みいただけます。",
            "voiceKey": VOICE["kounyuu"],
            "nextStage": "kounyuu",
            "actions": [],
            "followUp": "text",
        }
    if "体験" in t:
        return {
            "text": who + "無料体験コーナーへご案内いたします。"
                          "パルスコース入会前の無料コースを、こちらでご体験いただけます。",
            "voiceKey": VOICE["trial"],
            "nextStage": "trial",
            "actions": [],
            "followUp": "text",
        }
    if "相談" in t:
        return {
            "text": who + "ご相談を承ります。どのようなことか、お聞かせください。"
                          "個人的なお話は、ドームでもお伺いできます。",
            "voiceKey": VOICE["soudan"],
            "nextStage": "soudan",
            "actions": [],
            "followUp": "text",
        }
    if contains(t, ["ありがとう", "お礼"]):
        return {
            "text": who + "ありがとうございます。また何かございましたら、"
                          "いつでもお声がけください。",
            "voiceKey": None,
            "nextStage": "idle",
            "actions": [],
            "followUp": None,
        }
    if contains(t, ["こんにちは", "はじめまして", "よろしく"]):
        return {
            "text": who + "こんにちは。私はパルスです。ご案内を担当いたします。"
                          "ご相談、ご商談、ご購入、無料体験のご用件を承ります。",
            "voiceKey": VOICE["welcome"],
            "nextStage": "guidance",
            "actions": [],
            "followUp": "text",
        }
    # 自由文の既定応答（LLM未接続時）
    return {
        "text": who + "承知いたしました。ご相談、ご商談、ご購入、無料体験のうち、"
                      "ご希望をお聞かせください。",
        "voiceKey": None,
        "nextStage": stage if stage not in ("", "idle") else "guidance",
        "actions": [],
        "followUp": "text",
    }


def llm_reply(stage, name, text):
    """LLM応答（任意）。失敗時は None を返し、ルール応答へ落ちる。
    段階遷移とボイスの決定はルール側の判定を優先し、LLMは本文だけを差し替える。"""
    base = rule_reply(stage, name, text)
    # 段階を動かす重要な遷移（ドーム・購入等）はルールをそのまま使う
    if base["voiceKey"] is not None or base["nextStage"] in (
            "dome_invited", "dome_guiding", "dome_inside", "idle"):
        return base
    try:
        body = {
            "model": LLM_MODEL,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user",
                 "content": "相手の表示名: %s\n現在の段階: %s\n相手の言葉: %s"
                            % (name or "（不明）", stage, text)},
            ],
            "temperature": 0.5,
            "max_tokens": 220,
        }
        req = urllib.request.Request(
            LLM_ENDPOINT,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + LLM_API_KEY,
            },
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"]["content"].strip()
        if content:
            base["text"] = content
            return base
    except Exception:
        pass
    return base


def run_job(job_id, payload):
    try:
        stage = payload.get("stage", "idle")
        name = payload.get("displayName", "")
        text = payload.get("text", "")
        if LLM_ENDPOINT and LLM_API_KEY:
            reply = llm_reply(stage, name, text)
        else:
            reply = rule_reply(stage, name, text)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["reply"] = reply
                JOBS[job_id]["done"] = True
        # ログは段階と経路だけ。本文は残さない。
        print("job %s channel=%s stage=%s -> %s voice=%s"
              % (job_id, payload.get("channel", ""), stage,
                 reply.get("nextStage"), reply.get("voiceKey")), flush=True)
    except Exception as e:  # 応答不能でも poll が返せるようにする
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["reply"] = {
                    "text": "申し訳ございません。少しお時間をいただいてから、"
                            "もう一度お声がけください。",
                    "voiceKey": None,
                    "nextStage": payload.get("stage", "idle"),
                    "actions": [],
                    "followUp": "text",
                }
                JOBS[job_id]["done"] = True
        print("job %s failed: %s" % (job_id, e), flush=True)


def cleanup_jobs():
    now = time.time()
    with JOBS_LOCK:
        dead = [k for k, v in JOBS.items() if now - v["created"] > JOB_TTL]
        for k in dead:
            JOBS.pop(k, None)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # アクセスログは出さない
        pass

    def do_GET(self):
        if self.path == "/healthz":
            self._send(200, {"ok": True})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8")
            outer = json.loads(raw)
            request_str = outer.get("request", "")
            payload = json.loads(request_str) if request_str else {}
        except Exception:
            self._send(400, {"error": "bad request"})
            return

        cleanup_jobs()
        action = payload.get("action", "")
        if action == "start":
            job_id = "job-%d-%d" % (int(time.time() * 1000), threading.active_count())
            with JOBS_LOCK:
                JOBS[job_id] = {"created": time.time(), "done": False, "reply": None}
            th = threading.Thread(target=run_job, args=(job_id, payload), daemon=True)
            th.start()
            response = {"jobId": job_id, "status": "accepted"}
        elif action == "poll":
            job_id = payload.get("jobId", "")
            with JOBS_LOCK:
                job = JOBS.get(job_id)
            if job is None:
                response = {"status": "done", "reply": {
                    "text": "申し訳ございません。もう一度お声がけください。",
                    "voiceKey": None, "nextStage": "idle",
                    "actions": [], "followUp": "text"}}
            elif job["done"]:
                response = {"status": "done", "reply": job["reply"]}
            else:
                response = {"status": "pending"}
        else:
            response = {"status": "error", "errorReason": "unknown action"}

        self._send(200, {"verify": VERIFY_TOKEN,
                         "response": json.dumps(response, ensure_ascii=False)})

    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    if not VERIFY_TOKEN:
        raise SystemExit("CLUSTER_VERIFY_TOKEN が未設定です。CCKで発行した Verify Token を環境変数に設定してください。")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print("dialogue server listening on port %d (llm=%s)"
          % (PORT, "on" if (LLM_ENDPOINT and LLM_API_KEY) else "off"), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
