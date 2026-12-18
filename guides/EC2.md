# BENPOS on AWS EC2 — Setup & Day-to-Day Development Guide

This guide covers:

1. **First-time setup** of the BENPOS desk on a single AWS EC2 instance.
2. **Day-to-day development, deployment, ingest, and troubleshooting** on that instance.

Related references:

- [`deploy/ec2/README.md`](../deploy/ec2/README.md) — EC2 + Cloudflare Tunnel runbook and full troubleshooting detail.
- [`guides/Guide.md`](Guide.md) — S3 uploader, archive layout, read-only keys, and replay.
- [`README.md`](../README.md) — local pipeline and frontend development.

## Target architecture

```text
PC (D:\BENPOS)
  |  git push main
  |  scripts\upload-to-s3.cmd -> s3://benpos-bucket/raw-data/
  v
Internet --HTTPS--> Cloudflare edge
                        ^
                        | outbound-only tunnel (cloudflared container)
                        |
EC2 (Ubuntu 24.04, t3.medium, 30 GB gp3, ap-southeast-2)
  |- desk (benpos-desk:local)  127.0.0.1:3000 -> 3000
  |    |- ./data       <-> /mnt/share/data
  |    |- ./processed  <-> /mnt/share/processed
  |    `- ./company_map.csv <-> /app/company_map.csv
  |- cloudflared (Quick Tunnel now, named tunnel later)
  `- benpos-ingest.timer (every 15 minutes)
       |- aws s3 sync s3://benpos-bucket/raw-data/ -> /app/data/
       `- python -m benpos ingest ... (rebuild DB only when needed)
```

### Deployment inventory

| Item | Value |
| --- | --- |
| AWS account / region | `041888060654` / `ap-southeast-2` |
| EC2 instance | `benpos-desk`, Ubuntu 24.04 LTS **x86_64**, **`t3.medium`** (2 vCPU / 4 GB), 30 GB gp3, 2 GB swap |
| SSH key | existing `benpos.pem` pair in `ap-southeast-2` |
| Ingress | Security group inbound **TCP 22 from your IP only**; no 80/443/3000 |
| Egress | default all (Docker Hub, Cloudflare Tunnel, S3, apt) |
| IAM instance role | `benpos-desk-ec2` → `s3:ListBucket` (`raw-data/` prefix) + `s3:GetObject` on `benpos-bucket/raw-data/*` only |
| IMDS | hop limit **2**, tokens required |
| S3 archive | `s3://benpos-bucket/raw-data/` (8 BENPOS drops + `ca/Corporate_Actions.csv`) |
| App env | `/opt/benpos/.env`, `chmod 600`, app secrets only — **no AWS keys** |
| Local repo | `D:\BENPOS` |
| EC2 repo | `/opt/benpos` |
| Desk container | `benpos-desk`, published only on `127.0.0.1:3000` |
| Scheduled ingest | `benpos-ingest.timer` every 15 minutes, persistent |
| Exposure | Quick Tunnel now (`https://<words>.trycloudflare.com`); named tunnel later (`https://benpos.<domain>`) |

> In the commands below, replace `<ELASTIC-IP>`, `<instance-id>`, and `<your-domain>` with real values. The bucket, region, and key name can be changed if your deployment differs.

---

# Part A — First-time setup

## A1. Create the IAM role for S3 reads

In IAM → Policies → **Create policy** → JSON, create `benpos-desk-s3-read`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListArchivePrefix",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::benpos-bucket",
      "Condition": {
        "StringLike": { "s3:prefix": ["raw-data/", "raw-data/*"] }
      }
    },
    {
      "Sid": "ReadArchiveObjects",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::benpos-bucket/raw-data/*"
    }
  ]
}
```

- `s3:ListBucket` powers `/ingestion`'s `list-objects-v2`.
- `s3:GetObject` powers the S3 sync in the ingest timer.
- No `PutObject` permission: EC2 only reads the archive. Uploads still happen from your PC via the uploader.

Create role `benpos-desk-ec2` with trusted entity **AWS service → EC2**, attach the policy, then create an instance profile named `benpos-desk-ec2` containing that role.

## A2. Launch the EC2 instance

In EC2 → **Launch instance**:

| Setting | Value |
| --- | --- |
| Name | `benpos-desk` |
| AMI | Ubuntu Server 24.04 LTS **x86_64** (not ARM — DuckDB's Node binding is `linux-x64`) |
| Instance type | `t3.medium` |
| Key pair | key pair matching local `benpos.pem` |
| Network | default VPC, public IPv4, Elastic IP associated |
| Security group | `benpos-desk-sg`: inbound SSH 22 from `<your-ip>/32` only |
| Storage | 30 GB gp3 |
| Advanced → IAM instance profile | `benpos-desk-ec2` |
| Advanced → Metadata | response hop limit **2**, IMDSv2 tokens **required** |

**IMDS hop limit must be 2.** The AWS CLI runs inside a bridge-networked container and needs to reach instance-role credentials. With the default hop limit of 1, `aws` inside the container fails with `Unable to locate credentials`.

If missed at launch, run from an admin CLI or use EC2 console → Actions → Instance settings → Modify instance metadata options:

```bash
aws ec2 modify-instance-metadata-options --region ap-southeast-2 \
  --instance-id <instance-id> \
  --http-tokens required \
  --http-put-response-hop-limit 2
```

Associate an Elastic IP so the SSH address stays stable across stop/start.

## A3. SSH into EC2 and prepare the host

```powershell
ssh -i benpos.pem ubuntu@<ELASTIC-IP>
```

If Windows OpenSSH complains about key permissions:

```powershell
icacls .\benpos.pem /inheritance:r /grant:r "$($env:USERNAME):R"
```

### Base packages + Docker Engine and Compose plugin

```bash
sudo apt-get update
sudo apt-get install -y git ca-certificates curl

sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

CODENAME=$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null

sudo apt-get update
sudo apt-get install -y \
  docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin

sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu
```

Group membership applies only to a **new login**. Exit and reconnect:

```powershell
exit
ssh -i benpos.pem ubuntu@<ELASTIC-IP>
```

Verify Docker works without `sudo`:

```bash
id -nG          # must include docker
docker info --format '{{.ServerVersion}}'
docker compose version
```

### Create and persist 2 GB swap (before the first build)

The Next.js and pip build can spike memory on 4 GB RAM.

```bash
sudo swapon --show          # empty on a fresh instance

sudo fallocate -l 2G /swapfile
# If fallocate is unsupported/fails:
#   sudo rm -f /swapfile
#   sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress

sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile

grep -q '^/swapfile[[:space:]]' /etc/fstab \
  || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Verify swap is active and `/etc/fstab` works:

```bash
sudo swapon --show
free -h
sudo swapoff /swapfile && sudo swapon -a && sudo swapon --show
```

### Clone the repo

Make sure the EC2 deployment files have been committed and pushed to `main` first.

```bash
sudo install -d -o ubuntu -g ubuntu -m 0755 /opt/benpos
git clone https://github.com/saurabhkumar9901/BEN-POS.git /opt/benpos
cd /opt/benpos
git switch main
git pull --ff-only origin main

git log -1 --oneline
ls deploy/ec2

mkdir -p data processed   # owned by ubuntu instead of auto-created as root
```

`deploy/ec2` must contain `compose.quick.yml`, `compose.yml`, `benpos-ingest.service`, `benpos-ingest.timer`, `.env.example`, and `README.md`. If it is missing, the push has not been pulled yet.

## A4. Create `/opt/benpos/.env`

```bash
cd /opt/benpos
cp deploy/ec2/.env.example .env
nano .env
chmod 600 .env
git status --short      # .env must not appear
```

Fill in:

- `AUTH_USERNAME`, `AUTH_PASSWORD`, `PII_PASSWORD`, `SESSION_SECRET` — reuse the same app secrets as `D:\BENPOS\.env`.
- `S3_BUCKET=benpos-bucket`
- `S3_PREFIX=raw-data/`
- `S3_REGION=ap-southeast-2`
- `AWS_REGION=ap-southeast-2`
- `BENPOS_BIND=127.0.0.1`
- `BENPOS_PORT=3000`

Do **not** add `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_READ_KEY_ID`, or `S3_READ_SECRET` on EC2. S3 access comes from the instance role.

## A5. Build and start the desk

```bash
cd /opt/benpos
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health && echo
sudo ss -ltn | grep ':3000'
```

- First build takes about 5–10 minutes.
- Wait for `desk` to show **healthy**.
- `ss` must show `127.0.0.1:3000`, **not** `0.0.0.0:3000`.

If the container was started from an older checkout that still mapped `0.0.0.0:3000`:

```bash
docker compose up -d --force-recreate desk
```

## A6. Verify instance role and S3 access

Run the AWS CLI inside the desk container:

```bash
docker compose exec -T -w /app desk aws sts get-caller-identity
docker compose exec -T -w /app desk aws s3 ls s3://benpos-bucket/raw-data/ --recursive --summarize
```

Expected:

- Caller identity is an **assumed role** (`benpos-desk-ec2`), not `user/benpos-uploader`.
- 9 objects, about 345.6 MiB.

## A7. Install the ingest timer and bootstrap the database

```bash
cd /opt/benpos
sudo cp deploy/ec2/benpos-ingest.service deploy/ec2/benpos-ingest.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable benpos-ingest.timer

# Run the first ingest under systemd so an SSH disconnect cannot kill it.
sudo systemctl start --no-block benpos-ingest.service
journalctl -u benpos-ingest.service -f -n 50
```

The service:

1. Runs `aws s3 sync` from `s3://${S3_BUCKET}/${S3_PREFIX}` into `/app/data/`.
2. Runs `python -m benpos ingest --input data --output processed --company-map company_map.csv --ca-dir data/ca --wait 120`.

First run syncs about 345 MiB and parses all drops; allow several minutes. Expected tail:

```text
ingest: 8 new manifest row(s) (0 -> 8)
ingest: corporate actions <- data/ca/Corporate_Actions.csv
ca_events: 35 rows (1 parsed), 22281 non-desk rows skipped, factors for 4 company-snapshots
ingest: built processed/benpos.duckdb
```

Once it finishes, start the timer:

```bash
sudo systemctl start benpos-ingest.timer
systemctl list-timers benpos-ingest.timer
```

Verify data:

```bash
wc -l processed/_manifest.csv          # 9 lines = header + 8 drops
cat processed/_ca_manifest.csv

docker compose exec -T -w /app desk python - <<'PY'
import duckdb
con = duckdb.connect("processed/benpos.duckdb", read_only=True)
for q in [
    "select count(*) from manifest",
    "select count(*) from ca_events",
    "select count(*) from ca_snapshot_factors",
    "select count(distinct isin) from holdings",
]:
    print(q, "->", con.sql(q).fetchone()[0])
PY
```

Expected: manifest `8`, ca_events `35`, ca_snapshot_factors `4`, holdings ISINs `4`.

## A8. Expose it with Cloudflare Quick Tunnel

```bash
cd /opt/benpos
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml up -d
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml logs -f cloudflared
```

Copy the URL from the log:

```text
Your quick Tunnel has been created! Visit it at:
https://<random-words>.trycloudflare.com
```

Ctrl+C closes the log view only; the container keeps running. Retrieve the URL again later:

```bash
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml logs cloudflared \
  | grep -o 'https://[^ ]*\.trycloudflare\.com' | tail -1
```

Smoke test:

- Open `https://<quick-url>/login`; log in with `AUTH_USERNAME` / `AUTH_PASSWORD`.
- `/ingestion` shows 9 objects / 9 ingested; the Corporate actions row is **ingested**, rows **35**, flagged **0**, date **2026-11-20**.
- PII reveal works with `PII_PASSWORD`.
- From your PC, `curl.exe --max-time 5 http://<ELASTIC-IP>:3000` must time out or be refused.

> Quick Tunnel caveats: the URL changes whenever the `cloudflared` container is
> recreated or the instance reboots. There is no Cloudflare Access policy by
> design; authentication is the app's own login. Log in over the HTTPS URL so
> the `Secure` session cookie is kept.

## A9. Later: switch to a named tunnel with your own domain

1. Add your domain to Cloudflare (nameservers pointed at Cloudflare).
2. Zero Trust → **Networks → Tunnels → Create a tunnel** (Cloudflared). Copy the tunnel token.
3. Add a **Public hostname**: `benpos.<your-domain>` → service `http://desk:3000`.
4. On EC2 add the token to `.env`:
   ```bash
   nano /opt/benpos/.env     # append: CLOUDFLARE_TUNNEL_TOKEN=<token>
   ```
5. Switch overlays (same Compose project; `desk` stays up and `cloudflared` is recreated):
   ```bash
   cd /opt/benpos
   docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d
   docker compose -f docker-compose.yml -f deploy/ec2/compose.yml logs -f cloudflared
   ```
6. Open `https://benpos.<your-domain>`.

No security-group changes are needed; the tunnel is outbound-only. The old quick-tunnel URL stops working.

## A10. First-time setup checklist

- [ ] `docker compose ps` shows `desk` healthy and `cloudflared` up.
- [ ] `curl -fsS http://127.0.0.1:3000/api/health` succeeds.
- [ ] `sudo ss -ltn | grep ':3000'` shows `127.0.0.1:3000` only.
- [ ] `aws sts get-caller-identity` inside the container returns the EC2 role.
- [ ] `systemctl list-timers benpos-ingest.timer` shows an active schedule.
- [ ] `processed/_manifest.csv` has 8 drops; DB counts match local.
- [ ] `/login` and `/ingestion` work through the Cloudflare HTTPS URL.
- [ ] `sudo swapon --show` shows `/swapfile`, and `/etc/fstab` contains it.
- [ ] `.env` is mode `600`, gitignored, and contains no AWS keys.
- [ ] Reboot test passes: containers restart, timer persists, swap returns, tunnel works (Quick URL may change).

---

# Part B — Day-to-day development and operations

## B0. Ground rules

- **Develop locally, push to GitHub, deploy on EC2.** Do not edit application source files inside the EC2 checkout.
- **EC2 pulls from S3; it does not upload to S3.** Uploads still happen from the PC via `scripts\upload-to-s3.cmd` or Task Scheduler.
- **Only one desk container/replica.** DuckDB has a single writer lock; the timer and `/ingestion` passes `--wait 120` to retry.
- **`processed/` is disposable.** Rebuild it from `data/` or replay from S3; do not treat it as the archive of record.
- **Never commit** `.env`, `.pem`, or AWS keys. EC2 `.env` has app secrets only.
- **The timer only rebuilds the DB when a new drop or changed CA file triggers ingest.** Code changes that affect DB/corporate actions need a manual `build-db` after deployment.

## B1. Daily local development loop

### Option 1: Local Docker (matches EC2 best)

From `D:\BENPOS`:

```powershell
docker compose up -d --build
docker compose ps
curl.exe -fsS http://127.0.0.1:3000/api/health
```

- Open `http://localhost:3000`.
- `data/`, `processed/`, and `company_map.csv` are live bind mounts.
- Frontend/Python source is baked into the image, so after code edits rebuild:
  ```powershell
  docker compose up -d --build
  ```
- Local root compose binds to `127.0.0.1:3000` by default.

### Option 2: Native hot-reload for frontend iteration

Run the Python pipeline directly and the Next.js dev server natively (see `README.md` for dependencies):

```powershell
$env:PYTHONPATH = "src"
python -m benpos ingest --input data --output processed --company-map company_map.csv --ca-dir data/ca

cd frontend
npm run dev     # http://localhost:3000
```

Before deploying, always build the Docker image locally or let EC2 build it to catch build errors.

## B2. Deploy code changes to EC2

### Step 1: Commit and push locally

```powershell
cd D:\BENPOS
git status
git add <changed-files>
git commit -m "Describe the change"
git push origin main
```

### Step 2: Pull and rebuild on EC2

```bash
cd /opt/benpos
git status --short        # must be clean; see B4 if company_map.csv is modified
git pull --ff-only

# Active tunnel: Quick Tunnel
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml up -d --build

# Or, once on the named tunnel:
# docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d --build

docker compose ps
docker compose logs --tail=80 desk
```

`up -d --build` rebuilds the desk image and recreates the container. `data/`, `processed/`, and `company_map.csv` live in bind mounts and survive the rebuild.

### Step 3: Run any required DB rebuild

The timer will **not** rebuild the DB just because code changed. Use this table:

| What changed | What to run on EC2 after `git pull` + image rebuild |
| --- | --- |
| Frontend, API routes, styling, TypeScript only | Nothing else; smoke test the UI. |
| `company_map.csv` `security_code` / CA mapping, `db.py` views/CA logic | Rebuild DB: `build-db` command below. |
| `ca.py`, corporate-action parsing, snapshot factors | Rebuild DB: `build-db` command below. |
| Parser, normalize, schema, `pipeline.py`, raw Parquet output | Force reprocess all drops + rebuild DB: `ingest --force` command below. |
| New/changed file in S3 `raw-data/` | Nothing manually; timer handles it, or trigger the service for immediate run (B3). |

Rebuild the DB from existing Parquet (no drop re-parsing):

```bash
docker compose exec -T -w /app desk python -m benpos build-db \
  --output processed \
  --ca data/ca/Corporate_Actions.csv \
  --company-map company_map.csv \
  --wait 120
```

Reprocess all drops with the new parser/pipeline code, then rebuild DB (can take several minutes):

```bash
docker compose exec -T -w /app desk python -m benpos ingest \
  --input data \
  --output processed \
  --company-map company_map.csv \
  --ca-dir data/ca \
  --force \
  --wait 120
```

The rebuild commands run inside the container, so they use the freshly rebuilt image. Check logs and verify counts afterward (B5).

## B3. Data drops and corporate actions

### Normal flow (automatic)

1. On the PC, put new BENPOS `.txt` files in `D:\BENPOS\data\` and corporate-action CSVs in `D:\BENPOS\data\ca\`.
2. Upload the archive from the PC:
   ```powershell
   D:\BENPOS\scripts\upload-to-s3.cmd D:\BENPOS\data benpos-bucket raw-data
   ```
   The existing Task Scheduler job may do this every 15 minutes automatically (see `guides/Guide.md`).
3. The EC2 `benpos-ingest.timer` runs every 15 minutes:
   - `aws s3 sync` downloads new/changed objects into `/app/data/` (no deletion).
   - `python -m benpos ingest` parses new drops and rebuilds the DB when a drop was added or the newest CA file checksum changed.
4. Check `/ingestion` in the browser, or check logs on EC2.

### Trigger an immediate sync + ingest on EC2

```bash
sudo systemctl start benpos-ingest.service
journalctl -u benpos-ingest.service -f -n 50
```

This is the preferred manual trigger because it performs the S3 pull first.

### Trigger from the `/ingestion` page

The UI's **Ingest now** button runs `benpos ingest` against the container's local `/app/data/` only. It does **not** pull from S3. If new files were uploaded from the PC, sync first:

```bash
docker compose exec -T -w /app desk aws s3 sync \
  s3://benpos-bucket/raw-data/ /app/data/ --region ap-southeast-2
```

Then use **Ingest now** (or simply run the systemd service above).

### What the automatic ingest does and does not do

- New BENPOS drop in `data/` → parsed, manifest updated, DB rebuilt.
- Changed/new corporate-action CSV under `data/ca/` → newest file selected, checksum compared with `processed/_ca_manifest.csv`, DB rebuilt when changed.
- No new data and unchanged CA → logs `ingest: 0 new manifest row(s) ...` and `skipping build-db`.
- Uploaded files never overwrite or delete existing S3 objects; deleting a local file does not delete its archive object.

## B4. `company_map.csv` changes (important)

`/opt/benpos/company_map.csv` is bind-mounted into the container at `/app/company_map.csv`:

- It is editable on the host without rebuilding the image.
- It is **not** in S3; changes reach EC2 via Git push/pull (or direct host edit).
- During ingest/process, newly seen ISINs are auto-appended to the host `company_map.csv` with blank `company_name` and `security_code`.

### Fill in a new ISIN or add a CA `security_code`

```bash
cd /opt/benpos
nano company_map.csv
```

| Change | Action needed on EC2 |
| --- | --- |
| Add `security_code` for corporate-action matching (e.g. `JAMNA,520051`) | Rebuild DB (`build-db` from B2). The timer will not rebuild because the CA file did not change. |
| Add/change `company_name` for an ISIN whose drops are already parsed | Force reprocess (`ingest --force` from B2) so Parquet `company_name` is rewritten, then rebuild DB. |
| Add both for a brand-new ISIN before its first drop | Next ingest will pick up the name; build-db then resolves CA when a CA file is present. |

### Auto-appended ISINs dirty the EC2 Git tree

When the pipeline appends `INE...,,` to `/opt/benpos/company_map.csv`, the EC2 checkout is no longer clean. Before the next `git pull --ff-only`, reconcile it:

1. On EC2: inspect the appended rows:
   ```bash
   git status --short
   git diff company_map.csv
   ```
2. Copy the new rows into `D:\BENPOS\company_map.csv` on the PC, fill in `company_name` / `security_code`, commit, and push.
3. On EC2, restore the tracked file before pulling so the pull does not conflict:
   ```bash
   git checkout -- company_map.csv
   git pull --ff-only
   ```
   (Only do this after copying the auto-appended ISINs somewhere; `git checkout --` discards local additions.)

If you want to edit `company_map.csv` directly on EC2 instead, commit/push from EC2 or copy the file back to the PC; never let local and EC2 copies diverge before a pull.

## B5. Health checks, logs, and common commands

### Status and health

```bash
cd /opt/benpos
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health && echo
sudo ss -ltn | grep ':3000'
```

### Container logs

```bash
docker compose logs -f --tail=100 desk

# Quick Tunnel:
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml logs -f cloudflared

# Named Tunnel:
# docker compose -f docker-compose.yml -f deploy/ec2/compose.yml logs -f cloudflared
```

### Timer and ingest logs

```bash
systemctl list-timers benpos-ingest.timer
journalctl -u benpos-ingest.service --since "1 hour ago" --no-pager
sudo systemctl start benpos-ingest.service      # immediate S3 sync + ingest
```

### Database verification

```bash
cat processed/_ca_manifest.csv
wc -l processed/_manifest.csv

docker compose exec -T -w /app desk python - <<'PY'
import duckdb
con = duckdb.connect("processed/benpos.duckdb", read_only=True)
for q in [
    "select count(*) from manifest",
    "select count(*) from ca_events",
    "select count(*) from ca_snapshot_factors",
    "select count(distinct isin) from holdings",
]:
    print(q, "->", con.sql(q).fetchone()[0])
PY
```

### EC2 Git state

```bash
cd /opt/benpos
git status --short
git log -5 --oneline
```

### Disk, memory, swap

```bash
df -h /
free -h
sudo swapon --show
docker system df
```

If disk fills up, safely remove unused Docker build cache/images (bind-mounted data is unaffected):

```bash
docker image prune -f
docker builder prune -f
```

## B6. Changing `.env` on EC2

```bash
cd /opt/benpos
nano .env
chmod 600 .env

# Recreate the desk so updated env is loaded (quick URL stays if cloudflared is untouched):
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml up -d --force-recreate desk

# If the named tunnel token changed:
docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d --force-recreate cloudflared
```

Changing `CLOUDFLARE_TUNNEL_TOKEN` or switching tunnel overlays re-creates `cloudflared`; a Quick Tunnel URL is lost when re-created.

## B7. Backups, rollback, and security

- **Backups:** take periodic EBS snapshots of the instance/volume. The S3 archive is the permanent source of truth for `data/`; `processed/` is rebuildable. If `company_map.csv` auto-appends on EC2, commit/copy them back so they are not only on the EBS volume.
- **Rollback code:** prefer `git revert <bad-commit>` → push → EC2 `git pull --ff-only` + rebuild. Temporary testing can `git checkout <earlier-sha>` on EC2 and rebuild, then return to `main` when done.
- **Tunnel URL:** the Quick Tunnel URL is ephemeral. For a permanent URL, switch to the named tunnel and a domain you control.
- **Access control:** the security group exposes only SSH; the app is reached through Cloudflare over HTTPS. There is no Cloudflare Access layer in front of it (by design), so the app login (`AUTH_USERNAME` / `AUTH_PASSWORD`) and `PII_PASSWORD` are the gate. Keep those secrets strong and private.
- **Credential hygiene:** EC2 `.env` must contain no AWS keys. The instance role is read-only on `raw-data/*`. Local `D:\BENPOS\.env` and `benpos.pem` are gitignored; never share or commit them.
- **Updates:** `apt` patches on EC2 occasionally:
  ```bash
  sudo apt-get update && sudo apt-get upgrade -y
  sudo reboot   # after kernel updates, reconnect and verify stack/timer/swap
  ```

---

# Part C — Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `cp: cannot stat 'deploy/ec2/benpos-ingest.service': No such file or directory` | EC2 checkout is older than the deploy commit. `cd /opt/benpos && git pull --ff-only && ls deploy/ec2`. |
| `aws: Unable to locate credentials` inside container | IMDS hop limit is 1, or instance profile missing. Set hop limit 2 (A2) and retry. |
| `aws s3 ls` returns `AccessDenied` | Role policy missing `s3:ListBucket` on `raw-data/` prefix or `s3:GetObject` on `raw-data/*`. |
| `docker compose` says permission denied to Docker socket | Reconnect after `usermod -aG docker ubuntu`; timer uses `SupplementaryGroups=docker`. |
| `docker compose` cannot find `.env` or env vars missing | Run from `/opt/benpos`; check `chmod 600`, ownership `ubuntu:ubuntu`; recreate desk after editing `.env`. |
| `ss` shows `0.0.0.0:3000` | EC2 is on an old checkout or old container. Pull latest `docker-compose.yml`, then `docker compose up -d --force-recreate desk`. |
| Quick Tunnel URL stopped working | `cloudflared` was recreated/instance rebooted. Get the new URL from its logs, or switch to a named tunnel. |
| Quick tunnel reachable but named tunnel exits immediately | `CLOUDFLARE_TUNNEL_TOKEN` missing/wrong in `.env`; compose interpolation reads `/opt/benpos/.env`. Check logs. |
| Login succeeds but session doesn't stick | You are using `http://<EIP>:3000` instead of the HTTPS Cloudflare URL; the cookie is `Secure` in production. |
| `/ingestion` shows pending for a drop uploaded from PC | EC2 hasn't synced S3 yet. Wait for timer or run `sudo systemctl start benpos-ingest.service`; the UI's Ingest button alone doesn't pull S3. |
| Code change deployed, but DB/CA results unchanged | The timer skips `build-db` when no new drop/CA changed. Run `build-db` (B2) or `ingest --force` for parser changes. |
| `git pull --ff-only` fails: local changes to `company_map.csv` | Ingest auto-appended ISINs on EC2. Copy those rows back, commit on PC, then `git checkout -- company_map.csv` and pull (B4). |
| Ingest fails with DB writer lock timeout | Another ingest/build/DB reader is holding the lock longer than `--wait 120`. Retry; avoid overlapping manual runs. |
| Build or container killed during startup | No swap or memory pressure. Check `free -h`, `sudo swapon --show`, `dmesg -T | tail`. |
| Disk full | `df -h /`; clean unused Docker images/build cache: `docker image prune -f && docker builder prune -f`. Never delete `data/` or `processed/` to make room unless you intend to replay/rebuild. |
| `The requested image's platform (linux/amd64) does not match` / DuckDB native errors | Instance/AMI is ARM. Recreate on Ubuntu 24.04 **x86_64** (`uname -m` → `x86_64`). |
| `docker compose build` cannot find lockfile/package | Check `git status` and that `frontend/package-lock.json` is present; rebuild from `/opt/benpos` with `--no-cache` only if needed. |

---

# Part D — Quick command sheet

```bash
# SSH
ssh -i benpos.pem ubuntu@<ELASTIC-IP>

# On EC2: project root
cd /opt/benpos

# Status / health
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health && echo
sudo ss -ltn | grep ':3000'

# Deploy latest pushed code (Quick Tunnel active)
git pull --ff-only
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml up -d --build

# Deploy latest pushed code (Named Tunnel active)
git pull --ff-only
docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d --build

# Force S3 sync + ingest now
sudo systemctl start benpos-ingest.service
journalctl -u benpos-ingest.service -f -n 50

# Rebuild DB only (after CA logic / company_map security_code changes)
docker compose exec -T -w /app desk python -m benpos build-db \
  --output processed --ca data/ca/Corporate_Actions.csv \
  --company-map company_map.csv --wait 120

# Reprocess all drops + rebuild DB (after parser/pipeline code changes)
docker compose exec -T -w /app desk python -m benpos ingest \
  --input data --output processed --company-map company_map.csv \
  --ca-dir data/ca --force --wait 120

# Quick Tunnel logs / URL
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml logs -f cloudflared

# Named Tunnel switch (after token is in .env)
docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d
docker compose -f docker-compose.yml -f deploy/ec2/compose.yml logs -f cloudflared
```
