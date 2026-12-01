#!/usr/bin/env python3
"""public/ を Firebase Hosting に公開する（firebase CLI を使わず REST API で）。

認証ヘッダーは実行環境のプロキシが付与する前提（Claude Code のクラウド環境用）。
手元で使う場合は、環境変数 FIREBASE_TOKEN に `gcloud auth print-access-token` の値を入れる。

使い方: python3 scripts/deploy_hosting.py [site_id]
"""
import gzip
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

SITE = sys.argv[1] if len(sys.argv) > 1 else "kimochi-memo"
PROJECT = "kimochi-memo"
API = "https://firebasehosting.googleapis.com/v1beta1"
ROOT = Path(__file__).resolve().parent.parent / "public"
SKIP = set()


def call(method, url, body=None, data_file=None, content_type="application/json"):
    cmd = ["curl", "-sS", "-X", method, url, "-H", f"Content-Type: {content_type}", "-w", "\n%{http_code}"]
    token = os.environ.get("FIREBASE_TOKEN")
    if token:
        cmd += ["-H", f"Authorization: Bearer {token}"]
    if body is not None:
        cmd += ["--data-binary", json.dumps(body)]
    if data_file is not None:
        cmd += ["--data-binary", f"@{data_file}"]
    out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    text, _, code = out.rpartition("\n")
    code = int(code)
    try:
        payload = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError:
        payload = {"raw": text[:500]}
    return code, payload


def must(result, what):
    code, payload = result
    if code >= 300:
        sys.exit(f"{what} に失敗しました (HTTP {code}): {json.dumps(payload, ensure_ascii=False)[:800]}")
    return payload


# 1. サイトがなければ作る
code, _ = call("GET", f"{API}/sites/{SITE}")
if code == 404:
    must(call("POST", f"{API}/projects/{PROJECT}/sites?siteId={SITE}", body={}), "サイトの作成")
    print(f"サイト {SITE} を作成しました")
elif code >= 300:
    must((code, _), "サイトの確認")

# 2. バージョンを作る
version = must(call("POST", f"{API}/sites/{SITE}/versions", body={
    "config": {
        "headers": [
            {"glob": "**", "headers": {"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff"}},
            {"glob": "/icons/**", "headers": {"Cache-Control": "public, max-age=604800"}},
        ],
    },
}), "バージョンの作成")["name"]

# 3. ファイルを gzip してハッシュを登録
tmp = Path(os.environ.get("TMPDIR", "/tmp")) / "kimochi-deploy"
tmp.mkdir(parents=True, exist_ok=True)
files, blobs = {}, {}
for p in sorted(ROOT.rglob("*")):
    if p.is_dir() or p.name in SKIP or p.name.startswith("."):
        continue
    gz = gzip.compress(p.read_bytes(), mtime=0)
    h = hashlib.sha256(gz).hexdigest()
    files["/" + p.relative_to(ROOT).as_posix()] = h
    blob = tmp / h
    blob.write_bytes(gz)
    blobs[h] = blob
pop = must(call("POST", f"{API}/{version}:populateFiles", body={"files": files}), "ファイル一覧の登録")

# 4. 必要なファイルだけアップロード
for h in pop.get("uploadRequiredHashes", []):
    must(call("POST", f"{pop['uploadUrl']}/{h}", data_file=blobs[h], content_type="application/octet-stream"), f"アップロード {h[:8]}")
print(f"{len(files)} ファイル（うち {len(pop.get('uploadRequiredHashes', []))} 件を新規アップロード）")

# 5. 確定して公開
must(call("PATCH", f"{API}/{version}?update_mask=status", body={"status": "FINALIZED"}), "バージョンの確定")
must(call("POST", f"{API}/sites/{SITE}/releases?versionName={version}", body={}), "公開")
print(f"公開しました: https://{SITE}.web.app/")
