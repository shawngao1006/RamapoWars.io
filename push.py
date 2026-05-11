import os, base64, json, urllib.request, urllib.error, getpass

TOKEN = getpass.getpass("GitHub token: ")
OWNER = "shawngao1006"
REPO  = "RamapoWars"
API   = "https://api.github.com"
ROOT  = "/home/runner/workspace"

SKIP = {".git", "node_modules", ".local", "push.sh", "push.py"}

def api(method, path, data=None):
    url = f"{API}{path}"
    body = json.dumps(data).encode() if data else None
    req = urllib.request.Request(url, data=body, method=method)
    req.add_header("Authorization", f"token {TOKEN}")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/vnd.github+json")
    try:
        with urllib.request.urlopen(req) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code} on {method} {path}: {e.read().decode()[:200]}")
        return {}

# Get current HEAD
print("Getting current branch HEAD...")
ref = api("GET", f"/repos/{OWNER}/{REPO}/git/refs/heads/main")
base_sha = ref.get("object", {}).get("sha", "")
print(f"Base SHA: {base_sha}")

# Collect files
files = []
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in SKIP]
    for fname in filenames:
        fpath = os.path.join(dirpath, fname)
        rel   = os.path.relpath(fpath, ROOT)
        if any(part in SKIP for part in rel.split(os.sep)):
            continue
        files.append((rel, fpath))

print(f"Found {len(files)} files. Creating blobs...")

tree_items = []
for i, (rel, fpath) in enumerate(files):
    try:
        with open(fpath, "rb") as f:
            content = base64.b64encode(f.read()).decode()
    except Exception as e:
        print(f"  skip {rel}: {e}")
        continue
    blob = api("POST", f"/repos/{OWNER}/{REPO}/git/blobs", {
        "content": content, "encoding": "base64"
    })
    sha = blob.get("sha")
    if sha:
        tree_items.append({"path": rel, "mode": "100644", "type": "blob", "sha": sha})
    if (i+1) % 50 == 0:
        print(f"  {i+1}/{len(files)} blobs created...")

print(f"Creating tree with {len(tree_items)} entries...")
tree_data = {"tree": tree_items}
if base_sha:
    tree_data["base_tree"] = base_sha
tree = api("POST", f"/repos/{OWNER}/{REPO}/git/trees", tree_data)
tree_sha = tree.get("sha")
print(f"Tree SHA: {tree_sha}")

print("Creating commit...")
commit_data = {"message": "Initial commit", "tree": tree_sha}
if base_sha:
    commit_data["parents"] = [base_sha]
commit = api("POST", f"/repos/{OWNER}/{REPO}/git/commits", commit_data)
commit_sha = commit.get("sha")
print(f"Commit SHA: {commit_sha}")

print("Updating branch...")
result = api("PATCH", f"/repos/{OWNER}/{REPO}/git/refs/heads/main", {
    "sha": commit_sha, "force": True
})
if result.get("object", {}).get("sha") == commit_sha:
    print("\nSUCCESS - your code is on GitHub!")
else:
    print(f"\nFailed: {result}")
