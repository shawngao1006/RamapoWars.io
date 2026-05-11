#!/bin/bash
echo "Enter your GitHub personal access token:"
read -r TOKEN

OWNER="shawngao1006"
REPO="RamapoWars"
API="https://api.github.com"
WORKSPACE="/home/runner/workspace"

echo "Uploading files to GitHub via API..."

# Get or create the repo's default branch SHA
BASE_SHA=$(curl -s -H "Authorization: token $TOKEN" \
    "$API/repos/$OWNER/$REPO/git/refs/heads/main" | grep '"sha"' | head -1 | sed 's/.*"sha": "\([^"]*\)".*/\1/')

echo "Base SHA: $BASE_SHA"

# Build the tree payload - collect all source files
TREE_ITEMS="["
FIRST=1

while IFS= read -r -d '' FILE; do
    REL="${FILE#$WORKSPACE/}"
    CONTENT=$(base64 -w 0 "$FILE" 2> /dev/null) || continue

    if [ $FIRST -eq 0 ]; then TREE_ITEMS+=","; fi
    FIRST=0

    TREE_ITEMS+="{\"path\":\"$REL\",\"mode\":\"100644\",\"type\":\"blob\",\"content\":$(echo "$CONTENT" | python3 -c 'import sys,json; print(json.dumps(sys.stdin.read().rstrip()))')}"

done < <(find "$WORKSPACE" \
    -not -path '*/.git/*' \
    -not -path '*/node_modules/*' \
    -not -path '*/push.sh' \
    -not -path '*/.local/*' \
    -type f -print0)

TREE_ITEMS+="]"

echo "Creating tree..."
TREE_SHA=$(curl -s -X POST \
    -H "Authorization: token $TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"base_tree\":\"$BASE_SHA\",\"tree\":$TREE_ITEMS}" \
    "$API/repos/$OWNER/$REPO/git/trees" | grep '"sha"' | head -1 | sed 's/.*"sha": "\([^"]*\)".*/\1/')

echo "Tree SHA: $TREE_SHA"

echo "Creating commit..."
COMMIT_SHA=$(curl -s -X POST \
    -H "Authorization: token $TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"message\":\"Initial commit\",\"tree\":\"$TREE_SHA\",\"parents\":[\"$BASE_SHA\"]}" \
    "$API/repos/$OWNER/$REPO/git/commits" | grep '"sha"' | head -1 | sed 's/.*"sha": "\([^"]*\)".*/\1/')

echo "Commit SHA: $COMMIT_SHA"

echo "Updating branch..."
RESULT=$(curl -s -o /dev/null -w "%{http_code}" -X PATCH \
    -H "Authorization: token $TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"sha\":\"$COMMIT_SHA\",\"force\":true}" \
    "$API/repos/$OWNER/$REPO/git/refs/heads/main")

echo "HTTP status: $RESULT"

if [ "$RESULT" = "200" ]; then
    echo "SUCCESS - your code is on GitHub!"
else
    echo "FAILED"
fi
