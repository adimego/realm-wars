#!/usr/bin/env python3
"""Release helper. All database access is read-only.

  python3 scripts/release.py backup [--name release]
  python3 scripts/release.py check [--commit SHA] [--backup FILE]
  python3 scripts/release.py publish --approved [--name release]

publish requires Adam's approval of the release, previews and patch notes.
"""
import argparse, datetime, json, os, re, subprocess, sys, time, urllib.request, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = "adimego/realm-wars"
ENV = {k: v for k, v in os.environ.items() if k != "GITHUB_TOKEN"}
BACKUP_DIR = Path(os.environ.get("RW_BACKUP_DIR", "/workspace/rw-backups"))

def run(args, timeout=120, check=True, capture=True, env=None):
    r = subprocess.run(args, cwd=ROOT, env=ENV if env is None else env, text=True,
                       stdout=subprocess.PIPE if capture else None,
                       stderr=subprocess.PIPE if capture else None, timeout=timeout)
    if check and r.returncode:
        raise SystemExit("Command failed: " + " ".join(args) + ("\n" + (r.stderr or r.stdout or "")[-3000:] if capture else ""))
    return r.stdout.strip() if capture else r.returncode

def git(*args, **kw):
    return run(["git", *args], **kw)

def query(sql):
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    if not token:
        raise SystemExit("SUPABASE_ACCESS_TOKEN is required for read-only world backups.")
    req = urllib.request.Request(
        "https://api.supabase.com/v1/projects/vwehtgqpwijfhaxfyini/database/query/read-only",
        data=json.dumps({"query": sql}).encode(),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "realm-wars-backup"},
        method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise SystemExit("Supabase HTTP " + str(e.code) + ": " + e.read().decode()[:1000])

def backup(prefix):
    now = datetime.datetime.now().astimezone()
    prefix = re.sub(r"[^A-Za-z0-9_-]", "-", prefix)
    data = query("""select
      (select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb) from public.multiplayer_worlds w) as multiplayer_worlds,
      (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.game_saves s) as game_saves,
      (select count(*) from public.multiplayer_worlds) as world_count,
      (select count(*) from public.game_saves) as save_count""")[0]
    if not data["multiplayer_worlds"] or len(data["multiplayer_worlds"]) != data["world_count"] or len(data["game_saves"]) != data["save_count"]:
        raise SystemExit("Backup is incomplete; stopping.")
    data["exported_at"] = now.isoformat()
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    path = BACKUP_DIR / (prefix + "-" + now.strftime("%Y%m%d-%H%M%S") + ".json")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(data, f)
    json.loads(path.read_text())
    print("Backup:", path, flush=True)
    return str(path)

def runs_for(commit):
    data = json.loads(run(["gh", "run", "list", "-R", REPO, "--commit", commit, "--branch", "main",
                           "--limit", "20", "--json", "databaseId,name,status,conclusion,url,attempt"]))
    latest = {}
    for r in data:
        latest.setdefault(r["name"], r)
    return latest

def timeout_only_failure(run_id):
    r = subprocess.run(["gh", "run", "view", str(run_id), "-R", REPO, "--log-failed"],
                       cwd=ROOT, env=ENV, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)
    text = r.stdout
    failed = re.search(r"Tests\s+(\d+) failed", text)
    errors = re.findall(r"##\[error\](.*)", text)
    timeout_errors = [e for e in errors if "TestTimeoutError" in e]
    return bool(failed and errors) and len(timeout_errors) == len(errors) and len(timeout_errors) == int(failed.group(1))

def http_get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "realm-wars-release"}), timeout=30) as r:
        return r.status, r.read()

def check(commit, backup_file=None, base=None):
    commit = git("rev-parse", commit)
    files = git("diff", "--name-only", base or commit + "^", commit).splitlines()
    expects_fly = any(f.startswith(("src/game/", "server/")) or f in ("Dockerfile", "fly.toml", "package.json", "package-lock.json") for f in files)
    expected = {"Deploy to GitHub Pages"}
    if expects_fly:
        expected.add("Deploy Multiplayer Server (Fly.io)")
    deadline = time.time() + 2400
    reran = set()
    pending_rerun = {}
    while True:
        current = runs_for(commit)
        for name, r in current.items():
            if name in pending_rerun and r.get("attempt", 1) <= pending_rerun[name]:
                r["status"] = "in_progress"
        fly = current.get("Deploy Multiplayer Server (Fly.io)")
        if fly and fly["status"] == "completed" and fly["conclusion"] == "failure" and fly["databaseId"] not in reran:
            reran.add(fly["databaseId"])
            if timeout_only_failure(fly["databaseId"]):
                print("Fly failed only on test timeouts; rerunning once.", flush=True)
                run(["gh", "run", "rerun", str(fly["databaseId"]), "-R", REPO, "--failed"])
                pending_rerun[fly["name"]] = fly.get("attempt", 1)
                fly["status"] = "in_progress"
        if expected.issubset(current) and all(r["status"] == "completed" for n, r in current.items() if n in expected or n in current):
            break
        if time.time() > deadline:
            raise SystemExit("Timed out waiting for deployment workflows: " + json.dumps(current))
        time.sleep(20)

    ok = True
    print("Commit:", commit)
    for name, r in sorted(current.items()):
        print(name + ":", r["conclusion"], "(attempt " + str(r.get("attempt", 1)) + ")", r["url"])
        if name in expected and r["conclusion"] != "success":
            ok = False

    health = None
    for _ in range(12):
        try:
            status, body = http_get("https://realm-wars-server.fly.dev/health")
            health = json.loads(body)
            if status == 200 and health.get("ok"):
                break
        except Exception as e:
            health = {"ok": False, "error": str(e)}
        time.sleep(5)
    print("Server health:", json.dumps(health))
    ok = ok and bool(health and health.get("ok"))
    status, _ = http_get("https://adimego.github.io/realm-wars/")
    print("Pages HTTP:", status)
    ok = ok and status == 200

    worlds = query("select id, world, updated_at from public.multiplayer_worlds")
    before = {}
    if backup_file:
        before = {w["id"]: w["world"] for w in json.loads(Path(backup_file).read_text())["multiplayer_worlds"]}
    for row in worlds:
        w = row["world"]
        towns = {t["id"] for t in w["state"]["towns"]}
        players = w["players"]
        problems = []
        for p in players.values():
            if p.get("townId") not in towns:
                problems.append("missing castle for " + str(p.get("lordName")))
        old = before.get(row["id"])
        if old:
            if old.get("createdAt") != w.get("createdAt") or old.get("seed") != w.get("seed"):
                problems.append("world identity changed")
            for k, p in old["players"].items():
                now = players.get(k)
                if not now or now.get("userId") != p.get("userId") or now.get("townId") != p.get("townId"):
                    problems.append("human or castle changed: " + str(p.get("lordName")))
        print("World", row["id"] + ":", len(players), "humans,", len(w["state"]["bots"]), "bots,", len(w["state"]["towns"]),
              "towns;", "; ".join(problems) if problems else "intact")
        ok = ok and not problems
    missing = set(before) - {r["id"] for r in worlds}
    if missing or not worlds:
        print("Missing worlds:", sorted(missing))
        ok = False
    if not ok:
        raise SystemExit(1)

def publish(approved, name):
    if not approved:
        raise SystemExit("Refusing to release without --approved. Get Adam's approval for previews and patch notes first.")
    if git("status", "--porcelain"):
        raise SystemExit("Working tree is not clean.")
    git("fetch", "origin", "main")
    if subprocess.run(["git", "merge-base", "--is-ancestor", "origin/main", "HEAD"], cwd=ROOT, env=ENV).returncode:
        raise SystemExit("HEAD does not contain origin/main. Merge origin/main first.")
    patch = git("diff", "--name-only", "origin/main", "HEAD", "--", "src/game/config/patchNotes.ts")
    if not patch:
        raise SystemExit("This release does not change src/game/config/patchNotes.ts.")
    run(["timeout", "600", "npm", "test"], timeout=630, check=True, capture=False, env=os.environ.copy())
    run(["bash", "scripts/build.sh"], timeout=750, check=True, capture=False, env=os.environ.copy())
    saved = backup("pre-" + name)
    base = git("rev-parse", "origin/main")
    commit = git("rev-parse", "HEAD")
    git("push", "origin", "HEAD:refs/heads/main", capture=False)
    print("Pushed", commit, "to main", flush=True)
    time.sleep(10)
    # A release may consist of several commits; record which paths changed across the whole release.
    check(commit, saved, base)

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("backup"); b.add_argument("--name", default="pre-release")
    c = sub.add_parser("check"); c.add_argument("--commit", default="HEAD"); c.add_argument("--backup")
    r = sub.add_parser("publish"); r.add_argument("--approved", action="store_true"); r.add_argument("--name", default="release")
    a = p.parse_args()
    if a.cmd == "backup":
        backup(a.name)
    elif a.cmd == "check":
        check(a.commit, a.backup)
    else:
        publish(a.approved, a.name)

if __name__ == "__main__":
    main()
