# Deploy BENPOS desk on EC2 + Cloudflare Tunnel

Single EC2 instance in `ap-southeast-2` runs the same `benpos-desk` image built
from the root `Dockerfile`. Data stays on the instance's EBS volume; CA and
archive reads use an **instance role** (no static AWS keys on the server).
Cloudflare Tunnel exposes port 3000 over HTTPS without opening 80/443/3000 in
the security group.

```text
Internet --HTTPS--> Cloudflare edge
                        ^  outbound-only tunnel (cloudflared container)
                        |
EC2 (Ubuntu 24.04, t3.medium, 30 GB gp3, ap-southeast-2)
 |- desk (127.0.0.1:3000 -> 3000)
 |    |- ./data       <-> /mnt/share/data
 |    |- ./processed  <-> /mnt/share/processed
 |    `- ./company_map.csv <-> /app/company_map.csv
 |- cloudflared
 `- benpos-ingest.timer (every 15 min)
      |- aws s3 sync s3://benpos-bucket/raw-data/ -> /app/data/
      `- python -m benpos ingest ... (DuckDB rebuild when new data/CA)
```

Files in this folder:

| File | Purpose |
| --- | --- |
| `compose.quick.yml` | Ephemeral `trycloudflare.com` URL (works without a domain) |
| `compose.yml` | Stable named tunnel using `CLOUDFLARE_TUNNEL_TOKEN` from `.env` |
| `benpos-ingest.service` / `.timer` | Every-15-minute S3 sync + ingest |
| `.env.example` | EC2 env template (no AWS keys) |

[`deploy/compose.yml`](../compose.yml) is the unrelated local/ACA rehearsal
file; leave it alone.

## 0. Prerequisites

- The app changes **and these `deploy/ec2` files** are committed and pushed to
  `main` (the EC2 clone builds from `main`).
- AWS console access to account `041888060654`, region **ap-southeast-2**.
- Existing S3 bucket `benpos-bucket` with the archive under `raw-data/`.
- The private key matching the EC2 key pair you will use (e.g.
  `D:\BENPOS\benpos.pem`). Confirm that key pair exists in **ap-southeast-2**;
  if not, create a new key pair in the console and use its `.pem` instead.

## 1. IAM instance role for S3 (read-only)

Create the policy `benpos-desk-s3-read` (IAM -> Policies -> Create policy ->
JSON):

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

- `s3:ListBucket` on `raw-data/` powers `/ingestion`'s `list-objects-v2`.
- `s3:GetObject` on `raw-data/*` powers the bootstrap/timer `aws s3 sync`.
- No `PutObject` permission: EC2 cannot modify the archive.

Create role `benpos-desk-ec2` with trusted entity **AWS service -> EC2**,
attach that policy, then create an instance profile with the same name
(`benpos-desk-ec2`) containing the role. Attach it at launch below.

## 2. Launch the instance

EC2 -> **Launch instance**:

| Setting | Value |
| --- | --- |
| Name | `benpos-desk` |
| AMI | Ubuntu Server 24.04 LTS (x86_64 — not ARM; the DuckDB Node binding is `linux-x64`) |
| Instance type | `t3.medium` (2 vCPU / 4 GB) |
| Key pair | the pair matching your local `.pem` |
| Network | default VPC, public IPv4 (or Elastic IP) |
| Security group | create `benpos-desk-sg`: inbound **SSH 22 from `<your-ip>/32` only**; no 80/443/3000 |
| Storage | 30 GB gp3 |
| Advanced -> IAM instance profile | `benpos-desk-ec2` |
| Advanced -> Metadata | **response hop limit = 2**, IMDSv2 tokens **required** |

The hop limit **must be 2**: the `aws` CLI runs inside a bridge-networked
container and needs one hop to reach the instance metadata service. With the
default 1, the container gets `Unable to locate credentials`.

If it was missed at launch, fix it from an admin CLI (or EC2 console -> Actions
-> Instance settings -> Modify instance metadata options):

```bash
aws ec2 modify-instance-metadata-options --region ap-southeast-2 \
  --instance-id i-xxxxxxxxxxxxxxxxx \
  --http-tokens required \
  --http-put-response-hop-limit 2
```

Allocate an Elastic IP and associate it with the instance so SSH does not
change after a stop/start.

## 3. Host setup (SSH as `ubuntu`)

```bash
ssh -i benpos.pem ubuntu@<ELASTIC-IP>
```

### 3a. Base packages + Docker Engine and Compose plugin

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

Group membership only applies to a new login: **exit and reconnect** (`exit`,
then `ssh -i benpos.pem ubuntu@<ELASTIC-IP>`). Verify without `sudo`:

```bash
id -nG          # includes docker
docker info --format '{{.ServerVersion}}'
docker compose version
```

### 3b. 2 GB swap (before the first build)

The Next.js + pip build can spike memory on 4 GB; swap prevents OOM kills.

```bash
sudo swapon --show          # expected empty on a fresh instance

sudo fallocate -l 2G /swapfile
# If fallocate fails / is unsupported:
#   sudo rm -f /swapfile
#   sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress

sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile

grep -q '^/swapfile[[:space:]]' /etc/fstab \
  || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Verify it is active and that `/etc/fstab` persists it:

```bash
sudo swapon --show
free -h
sudo swapoff /swapfile && sudo swapon -a && sudo swapon --show
```

### 3c. Clone the repo

```bash
sudo install -d -o ubuntu -g ubuntu -m 0755 /opt/benpos
git clone https://github.com/saurabhkumar9901/BEN-POS.git /opt/benpos
cd /opt/benpos
git switch main
git pull --ff-only origin main
git log -1 --oneline
ls deploy/ec2

# Bind-mount dirs owned by ubuntu instead of being auto-created as root.
mkdir -p data processed
```

If `deploy/ec2` is missing, the latest deploy files have not been pushed yet;
push them, then `git pull --ff-only`.

## 4. Create `/opt/benpos/.env`

Start from the template and fill in the **same** app secrets as the desk PC's
`.env`. Do not add `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`S3_READ_KEY_ID`, or `S3_READ_SECRET`.

```bash
cd /opt/benpos
cp deploy/ec2/.env.example .env
nano .env        # replace the AUTH_PASSWORD / PII_PASSWORD / SESSION_SECRET placeholders
chmod 600 .env
git status --short   # .env must not appear (it is gitignored)
```

## 5. Build and start the desk

```bash
cd /opt/benpos
docker compose up -d --build
```

The first build takes ~5-10 minutes. Wait for `healthy`:

```bash
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health && echo
```

Confirm port 3000 is reachable only on loopback, not `0.0.0.0`:

```bash
sudo ss -ltn | grep ':3000'
```

## 6. Verify the instance role reaches S3

Run inside the container:

```bash
docker compose exec -T -w /app desk aws sts get-caller-identity
docker compose exec -T -w /app desk aws s3 ls s3://benpos-bucket/raw-data/ --recursive --summarize
```

Expected:

- `get-caller-identity` shows an **assumed role** (`benpos-desk-ec2`), not an
  IAM user.
- The listing shows 9 objects, ~345.6 MiB (8 BENPOS drops + `ca/Corporate_Actions.csv`).

If it says `Unable to locate credentials`, set the metadata hop limit to 2
(section 2) and retry.

## 7. Install the 15-minute ingest timer and bootstrap the database

The service does two things in order:

1. `aws s3 sync s3://${S3_BUCKET}/${S3_PREFIX} /app/data/` (read-only pull from S3)
2. `python -m benpos ingest --input data --output processed --company-map company_map.csv --ca-dir data/ca --wait 120`

```bash
cd /opt/benpos
sudo cp deploy/ec2/benpos-ingest.service deploy/ec2/benpos-ingest.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable benpos-ingest.timer

# Run the first ingest under systemd so an SSH disconnect cannot kill it.
sudo systemctl start --no-block benpos-ingest.service
journalctl -u benpos-ingest.service -f -n 50
```

First run syncs 345.6 MiB and parses all drops; allow several minutes. Expected
tail:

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

Verify the data landed and matches the local desk:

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

Expected: `manifest` 8, `ca_events` 35, `ca_snapshot_factors` 4, `holdings`
ISINs 4. `_ca_manifest.csv` shows `rows=35`, `flagged=0`,
`max_ex_date=2026-11-20`.

A second run must be a no-op:

```bash
sudo systemctl start benpos-ingest.service
journalctl -u benpos-ingest.service --no-pager -n 20
# ingest: 0 new manifest row(s) (8 -> 8)
# ingest: nothing new, skipping build-db
```

## 8. Expose it with a Quick Tunnel (no domain needed)

```bash
cd /opt/benpos
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml up -d
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml logs -f cloudflared
```

Look for:

```text
Your quick Tunnel has been created! Visit it at:
https://<random-words>.trycloudflare.com
```

Ctrl+C only closes the log view; `cloudflared` keeps running. Get the URL again
later with:

```bash
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml logs cloudflared \
  | grep -o 'https://[^ ]*\.trycloudflare\.com' | tail -1
```

Smoke test from your PC browser:

- `https://<quick-url>/login` loads; sign in with `AUTH_USERNAME` / `AUTH_PASSWORD`.
- `/ingestion`: 9 objects / 9 ingested; the Corporate actions row shows
  **ingested**, rows **35**, flagged **0**, date **2026-11-20**.
- PII reveal works with `PII_PASSWORD`.
- Dashboards and holder pages load.

Security checks:

```bash
# On EC2: should show 127.0.0.1:3000 only.
sudo ss -ltn | grep ':3000' || true

# On your PC: should time out / be refused (SG allows SSH only).
curl.exe --max-time 5 http://<ELASTIC-IP>:3000
```

> The Quick Tunnel URL changes whenever `cloudflared` is recreated or the
> instance reboots. Anyone with the URL reaches the login page; access control
> is the app's own login (no Cloudflare Access).

## 9. Later: switch to a named tunnel with your own domain

1. Add your domain to Cloudflare (nameservers switched to Cloudflare).
2. Zero Trust -> **Networks -> Tunnels -> Create a tunnel** (Cloudflared).
   Copy the tunnel token.
3. Add a **Public hostname**: `benpos.<your-domain>` -> service
   `http://desk:3000`.
4. On EC2 append the token to `.env`:
   ```bash
   nano /opt/benpos/.env      # add: CLOUDFLARE_TUNNEL_TOKEN=<token>
   ```
5. Swap the overlay (same project, `desk` stays up; `cloudflared` is recreated):
   ```bash
   cd /opt/benpos
   docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d
   docker compose -f docker-compose.yml -f deploy/ec2/compose.yml logs -f cloudflared
   ```
6. Open `https://benpos.<your-domain>`.

No security-group changes are needed; the tunnel is outbound-only. The old
`trycloudflare.com` URL stops working once the quick-tunnel container is
replaced.

## 10. Operations

**Logs**

```bash
docker compose logs --tail=100 desk
journalctl -u benpos-ingest.service --since "1 hour ago" --no-pager
systemctl list-timers benpos-ingest.timer
```

**New drops**

Any files uploaded to `s3://benpos-bucket/raw-data/` are pulled and ingested by
the timer within 15 minutes (read-only sync; existing local files updated,
nothing deleted). A new/changed CA file is detected by checksum and rebuilds
the DB even when no BENPOS drops changed.

**App updates** (after you push to `main`)

```bash
cd /opt/benpos
git pull --ff-only
# Quick-tunnel instance:
docker compose -f docker-compose.yml -f deploy/ec2/compose.quick.yml up -d --build
# Named-tunnel instance:
# docker compose -f docker-compose.yml -f deploy/ec2/compose.yml up -d --build
```

`data/`, `processed/`, and `company_map.csv` live in bind mounts and survive
rebuilds. The app image itself is data-free.

**Backups**

`processed/` and any changes to `data/` / `company_map.csv` are only on EBS;
take periodic EBS snapshots. The raw archive is already in S3.

**Reboot test**

```bash
sudo reboot
```

After reconnecting: `docker compose ps` should show `desk` healthy and
`cloudflared` up, `systemctl list-timers benpos-ingest.timer` should be active,
`sudo swapon --show` should show `/swapfile`, and the named-tunnel hostname (or
a new Quick Tunnel URL in its logs) works. During boot, restart can take a
minute; `depends_on` makes `cloudflared` wait for `desk` to be healthy.

## 11. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `aws: Unable to locate credentials` in container | Metadata hop limit is 1; set it to 2 (section 2), or instance profile is missing. |
| `aws s3 ls` -> `AccessDenied` | Role policy missing `s3:ListBucket` or the `raw-data/` prefix condition. |
| Ingest service exits non-zero on `aws s3 sync` | Check `journalctl -u benpos-ingest.service -n 100`, role `s3:GetObject`, and that `S3_BUCKET`/`S3_PREFIX` are set in `.env`. |
| `permission denied ... docker.sock` | Reconnect after `usermod -aG docker ubuntu`; for timer, verify `SupplementaryGroups=docker` in the unit. |
| `docker compose` cannot find `.env` | Run from `/opt/benpos` or pass `--env-file /opt/benpos/.env`; file must be readable by `ubuntu`. |
| Container OOM during build/start | Confirm `free -h` shows swap; `sudo swapon --show`; check `dmesg -T | tail`. |
| Build tries to download DuckDB for wrong arch | Instance must be **x86_64** Ubuntu 24.04 (`uname -m` -> `x86_64`). |
| Quick-tunnel URL unreachable / changed | `docker compose ... logs cloudflared`; recreate with `up -d`; URL is not stable. |
| Named tunnel exits immediately | `CLOUDFLARE_TUNNEL_TOKEN` missing/wrong in `.env` (compose interpolation reads `/opt/benpos/.env`); check logs. |
| Login succeeds but cookie isn't kept | Use the HTTPS Cloudflare URL, not `http://<EIP>:3000` (cookie is `Secure` in production). |
| SSH from Windows complains about key permissions | Tighten ACLs: `icacls .\benpos.pem /inheritance:r /grant:r "$($env:USERNAME):R"`. |
| Port 3000 shows `0.0.0.0:3000` | You are on an old checkout; pull the version with `BENPOS_BIND` loopback mapping and recreate: `docker compose up -d --force-recreate desk`. |
