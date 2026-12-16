# BENPOS S3 Upload Guide

This guide explains how to run and automate the S3 uploader at:

```text
D:\BENPOS\scripts\upload-to-s3.cmd
```

The uploader scans a local folder recursively and uploads files whose S3 keys do not already exist. It never deletes local files, overwrites existing S3 objects, or deletes S3 objects.

Sections 1–6 cover producing the archive. Sections 7–8 cover consuming it: the scheduled ingest job on the desk, the read-only key the frontend uses, and replaying the archive from scratch.

## 1. Prerequisites

Before running the uploader, confirm that:

- Windows PowerShell 5.1 or later is available.
- AWS CLI is installed and available on `PATH`.
- AWS credentials are configured.
- The destination S3 bucket already exists.
- The AWS identity can list the bucket and upload objects to the intended prefix.

Verify the AWS CLI and credentials:

```cmd
aws --version
aws sts get-caller-identity
```

If `get-caller-identity` returns `InvalidClientTokenId`, the configured access key is missing, inactive, or invalid. Reconfigure it with:

```cmd
aws configure
```

Do not store access keys or secret keys in this repository.

### Recommended bucket configuration

For a private BENPOS archive bucket, use:

- General purpose bucket
- Region matching the intended AWS region, for example `ap-south-1`
- Object ownership: **Bucket owner enforced** (ACLs disabled)
- All four **Block Public Access** options enabled
- Versioning enabled
- Default encryption: **SSE-S3** or **SSE-KMS** according to company policy
- Object Lock disabled unless a formal retention policy requires it

The uploader uses the AWS CLI's standard credential chain. It honors environment variables such as `AWS_PROFILE` and `AWS_REGION`.

Example:

```cmd
set AWS_PROFILE=benpos-uploader
set AWS_REGION=ap-south-1
```

### Required IAM permissions

Use a dedicated IAM user or role rather than root credentials. The uploader needs permission equivalent to:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListBENPOSBucket",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket",
        "s3:GetBucketLocation"
      ],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME"
    },
    {
      "Sid": "UploadBENPOSObjects",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/raw-data/*"
    }
  ]
}
```

Replace `YOUR-BUCKET-NAME` with the actual bucket name. Change the object resource when using a different prefix. `s3:PutObject` also authorizes the individual multipart parts; `s3:AbortMultipartUpload` is what lets the uploader discard a partial upload after a failure.

## 2. Run the uploader manually

Open Command Prompt from any directory.

### Syntax

```cmd
scripts\upload-to-s3.cmd <source-folder> <bucket> [prefix]
```

Arguments:

| Argument | Required | Description |
|---|---:|---|
| `source-folder` | Yes | Local folder to scan recursively |
| `bucket` | Yes | Existing destination S3 bucket name |
| `prefix` | No | S3 key prefix beneath the bucket |

### Example with the BENPOS data folder

From `D:\BENPOS`:

```cmd
scripts\upload-to-s3.cmd D:\BENPOS\data my-bucket raw-data
```

Using an absolute script path from any directory:

```cmd
D:\BENPOS\scripts\upload-to-s3.cmd D:\BENPOS\data my-bucket raw-data
```

The prefix is optional. Without it, local relative paths are written directly under the bucket root:

```cmd
D:\BENPOS\scripts\upload-to-s3.cmd D:\BENPOS\data my-bucket
```

Always quote paths containing spaces.

### How keys are mapped

With the prefix `raw-data`:

| Local file | S3 object |
|---|---|
| `D:\BENPOS\data\report.txt` | `s3://my-bucket/raw-data/report.txt` |
| `D:\BENPOS\data\2026\july\report.txt` | `s3://my-bucket/raw-data/2026/july/report.txt` |

The `raw-data/` prefix does not need to be created manually. S3 creates it implicitly when the first object is uploaded.

## 3. Understand the output

A successful first run should resemble:

```text
Source:      D:\BENPOS\data
Destination: s3://my-bucket/raw-data
Files found: 10 (342.9 MB)

SKIP   raw-data/already-present.txt
  [##----------------------]  10%  1/10 files  uploaded=0 skipped=1 failed=0
UPLOADING [2/10] raw-data/example.txt (168.8 MB)
    [########------------]  41%  69.2 MB / 168.8 MB  113 KB/s  ETA 14m 52s |
UPLOAD [2/10] raw-data/example.txt (168.8 MB in 25m 18s, 111 KB/s)
  [####--------------------]  20%  2/10 files  uploaded=1 skipped=1 failed=0

Summary: uploaded=9, skipped=1, failed=0
```

The script:

- Recursively scans all regular files, regardless of extension.
- Preserves the source folder's relative directory structure.
- Lists existing objects under the destination prefix once.
- Skips an object when its key already exists.
- Prints the active file, its size, and the current file number before uploading it.
- Shows a byte-level progress bar for the file being transferred, with the amount
  sent, the average speed, and a remaining-time estimate.
- Displays an overall file-count progress bar after each file completes.
- Uses a conditional S3 write so concurrent runs cannot overwrite an existing key.
- Continues processing if an individual upload fails.
- Rejects individual files larger than 5 GB.
- Prints a final uploaded, skipped, and failed summary.
- Leaves local files and existing S3 objects unchanged.

### How progress is reported

Files of 1 MB or larger upload as S3 multipart uploads in 5 MB parts. The in-file
bar advances as each part finishes, and the trailing `| / - \` character ticks
every half second so the run never looks frozen. 5 MB is the smallest part size S3
accepts, so finer granularity is not possible.

The no-overwrite rule is still atomic. Parts are uploaded first, and the object is
only created when the upload completes; completion carries `If-None-Match: *`. If
another process creates the same key while parts are still transferring, completion
fails with `412 Precondition Failed`, the file is reported as `SKIP`, and the
unfinished multipart upload is aborted so it leaves nothing behind in the bucket.

Files smaller than 1 MB use a single conditional `PutObject` request. They finish in
seconds, so they show a `sending <size>` line instead of a bar.

When the console output is redirected to a file, the bar is replaced by a plain
progress line printed roughly every 15 seconds, keeping captured logs readable.

Transfer speed depends on the network path to the bucket's region. On a slow link a
single part can take a minute or more, so check the reported speed and ETA before
assuming the run has stalled.

The script prints to the console only; it does not create a persistent log file.

### Exit codes

| Exit code | Meaning |
|---:|---|
| `0` | The run completed with no failed uploads |
| `1` | Validation, AWS, bucket, listing, or file-upload failure |
| `2` | Incorrect command-line usage |

## 4. Verify the upload and idempotency

List the uploaded objects:

```cmd
aws s3 ls s3://YOUR-BUCKET-NAME/raw-data/ --recursive --human-readable
```

Run the uploader a second time:

```cmd
D:\BENPOS\scripts\upload-to-s3.cmd D:\BENPOS\data YOUR-BUCKET-NAME raw-data
```

Existing files should now be skipped:

```text
Summary: uploaded=0, skipped=10, failed=0
```

A second successful run is important before automating the task.

## 5. Troubleshooting

### `InvalidClientTokenId`

AWS rejected the access key ID. Verify that the credentials were created in the account that owns the bucket and are still active:

```cmd
aws configure
aws sts get-caller-identity
```

### `403 Forbidden` or `AccessDenied`

The credentials are valid but lack permission. Confirm that the IAM policy includes:

- `s3:ListBucket` on the bucket ARN
- `s3:PutObject` on the bucket and prefix ARN
- `s3:AbortMultipartUpload` and `s3:ListMultipartUploadParts` on the prefix ARN

### Bucket does not exist or is not accessible

Check the bucket name and region:

```cmd
aws s3api head-bucket --bucket YOUR-BUCKET-NAME
aws s3api get-bucket-location --bucket YOUR-BUCKET-NAME
```

### AWS CLI was not found

Confirm that `aws` is available in the same environment used by the task:

```cmd
where aws
aws --version
```

If it is installed but not on the system `PATH`, add its installation directory to the system or user `PATH`.

### A file is reported as larger than 5 GB

This uploader intentionally rejects files larger than 5 GB instead of switching to a higher part count. Split such files before uploading, or raise the limit in `upload-to-s3.ps1` after reviewing the 10,000-part ceiling.

### The upload appears to hang

Large files can take a long time on a slow connection, and the bar only advances once
per 5 MB part. Watch the speed and `ETA` values: a steady `KB/s` figure with a ticking
spinner means the transfer is progressing. A speed of `...` for more than a minute, or
a spinner that stops moving, points at a stalled connection instead.

## 6. Set up Windows Task Scheduler

Create the scheduled task only after a manual upload and a second idempotent run both succeed.

### Open Task Scheduler

Press **Win + R**, enter:

```text
taskschd.msc
```

Select **Create Task** in the right pane. Use **Create Task**, not **Create Basic Task**, so all trigger and concurrency options are available.

### General tab

Enter:

```text
Name:
BENPOS S3 Upload

Description:
Upload D:\BENPOS\data to S3 on a schedule
```

Under **Security options**:

- Run the task as the Windows user whose AWS credentials are configured.
- For the simplest setup, choose **Run only when user is logged on**.
- Alternatively, choose **Run whether user is logged on or not** and securely store that Windows account's password.
- Do not run the task as `SYSTEM` unless AWS credentials are explicitly configured for that account.

If using a named AWS profile, ensure `AWS_PROFILE` is available in the environment of the account running the task.

### 15-minute schedule

On the **Triggers** tab, select **New**.

Choose:

```text
Begin the task:
On a schedule

Settings:
Daily

Start:
Today at the desired start time
```

In **Advanced settings**, enable:

```text
Repeat task every:
15 minutes

for a duration of:
Indefinitely
```

Ensure **Enabled** is selected, then click **OK**.

### Weekly schedule

For a weekly run, for example every Monday at 9:00 AM, use:

```text
Begin the task:
On a schedule

Settings:
Weekly

Start:
The next Monday at 9:00 AM

Recur every:
1 week

Days:
Monday
```

If an advanced **Repeat task every** option is present, leave it unchecked so the task does not also repeat every 15 minutes.

To change an existing schedule later:

1. Open **Properties** on the task.
2. Open the **Triggers** tab.
3. Edit or delete the existing trigger.
4. Add the new **Daily** or **Weekly** trigger.
5. Save the task.

### Action

On the **Actions** tab, select **New**, then choose **Start a program**.

Enter:

```text
Program/script:
C:\Windows\System32\cmd.exe

Add arguments:
/d /c ""D:\BENPOS\scripts\upload-to-s3.cmd" "D:\BENPOS\data" "YOUR-BUCKET-NAME" "raw-data""

Start in:
D:\BENPOS
```

Replace `YOUR-BUCKET-NAME` with the actual bucket name. Preserve the nested quotes exactly as shown.

If the task does not use a prefix, remove `"raw-data"` and its preceding space from the arguments.

### Conditions

On the **Conditions** tab:

- If this is a laptop, uncheck **Start the task only if the computer is on AC power**.
- Leave the network conditions at their defaults unless a specific connection is required.
- Optionally enable **Wake the computer to run this task**.

### Task behavior and overlapping runs

On the **Settings** tab:

```text
Allow task to be run on demand:
Enabled

Run task as soon as possible after a scheduled start is missed:
Enabled

If the task is already running:
Do not start a new instance
```

Preventing overlapping runs is important when an upload takes longer than 15 minutes. The next scheduled run starts after the current run finishes.

### Test the scheduled task

1. Select **BENPOS S3 Upload**.
2. Choose **Run**.
3. Wait for the task to finish.
4. Check the **Last Run Result** value.

A successful result is:

```text
0x0
```

A result of `0x1` indicates a failure. Run the same command manually to see the console error:

```cmd
D:\BENPOS\scripts\upload-to-s3.cmd D:\BENPOS\data YOUR-BUCKET-NAME raw-data
```

Task Scheduler does not display the uploader's console summary, so the **Last Run Result** and the S3 object listing are the primary verification methods.

### Verify the registered schedule

Run:

```cmd
schtasks /Query /TN "BENPOS S3 Upload" /V /FO LIST
```

Check the next run time and schedule type. For the weekly example, the task should show a Monday run rather than a 15-minute interval.

### Operational behavior

- A scheduled run scans the complete source folder every time.
- Files added after the previous run are uploaded on the next scheduled run.
- Existing S3 keys are skipped.
- Files that failed previously are retried.
- A missed run starts when the computer next becomes available if the missed-start option is enabled.
- The computer must be powered on for the task to run.

## 7. Schedule the ingest job

Uploading is only half the loop. A second, independent task parses the drops on the desk:

```cmd
cd /d D:\BENPOS
set PYTHONPATH=src
python -m benpos ingest --input data --output processed --company-map company_map.csv
```

`PYTHONPATH=src` is required: the package lives in `src/` and is not installed. The frontend sets the same variable when it runs the command.

What it does:

1. Reads `data/*.txt` (and the newest `data/ca/*.csv` as the corporate-action file).
2. Skips every file whose name and MD5 are already recorded in `processed/_manifest.csv`.
3. Rebuilds `processed/benpos.duckdb` **only** when at least one drop was actually added.
4. Exits `0` when there was nothing new, so a quiet 15-minute run is not an error.

Confirm it works before scheduling it:

```cmd
cd /d D:\BENPOS
set PYTHONPATH=src
python -m benpos ingest --input data --output processed --company-map company_map.csv
```

A run with no new drops prints:

```text
ingest: 0 new manifest row(s) (8 -> 8)
ingest: nothing new, skipping build-db
```

### Create the second task

Create it the same way as **BENPOS S3 Upload** in section 6, with these differences:

| Field | Value |
|---|---|
| Name | `BENPOS Ingest` |
| Trigger | Daily, repeat every 15 minutes, indefinitely |
| Program/script | `C:\Windows\System32\cmd.exe` |
| Add arguments | `/d /c "cd /d D:\BENPOS && set PYTHONPATH=src && python -m benpos ingest --input data --output processed --company-map company_map.csv >> D:\BENPOS\processed\_ingest_task.log 2>&1"` |
| Start in | `D:\BENPOS` |

Use the same Windows account as the uploader task. If `python` is not on that account's `PATH`, replace it with the full path to `python.exe`.

### The two tasks are independent

- Neither task calls the other, and neither waits for the other.
- Both are idempotent, so the order does not matter: uploading first or ingesting first gives the same end state.
- Keep **If the task is already running: Do not start a new instance** on both.
- If a run holds `benpos.duckdb` and another process needs it, the writer retries for 120 seconds (`--wait 120` is the default) and then exits nonzero. Task Scheduler reports that as `0x1`; close whatever holds the database, or raise `--wait`.

### Verify

```cmd
schtasks /Query /TN "BENPOS Ingest" /V /FO LIST
```

and

```cmd
powershell -Command "Get-Content D:\BENPOS\processed\_ingest_task.log -Tail 20"
```

The scheduled log and the log written by **Ingest now** on the `/ingestion` page are separate files, so a manual run never overwrites the task's history.

## 8. Consume the archive

### What lands in the bucket

| S3 prefix | Contents | Written by |
|---|---|---|
| `raw-data/` | every file under `D:\BENPOS\data`, relative path preserved | the uploader |
| `raw-data/ca/` | `D:\BENPOS\data\ca\*.csv` (corporate actions) | the uploader |

`processed/` (Parquet, `_manifest.csv`, `benpos.duckdb`) is **not** uploaded. It is derived data and can be rebuilt from the archive.

### A read-only key for the desk

The frontend only lists objects, so give it its own key:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListBENPOSArchive",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket",
        "s3:GetBucketLocation"
      ],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME"
    }
  ]
}
```

That is enough for the listing the status page performs. If you later add object downloads, also grant `s3:GetObject` on `arn:aws:s3:::YOUR-BUCKET-NAME/raw-data/*`.

Do not reuse the uploader's write key in the web application.

### Frontend configuration

Put these in `frontend/.env.local`:

| Variable | Example | Purpose |
|---|---|---|
| `S3_BUCKET` | `benpos-bucket` | bucket the uploader writes to |
| `S3_PREFIX` | `raw-data/` | prefix the status page scans |
| `S3_REGION` | `ap-southeast-2` | region for the AWS CLI calls |
| `S3_READ_KEY_ID` | `AKIA...` | read-only access key id |
| `S3_READ_SECRET` | `...` | read-only secret |

If `S3_READ_KEY_ID` and `S3_READ_SECRET` are omitted, the AWS default credential chain is used. On a laptop that resolves to the uploader's profile, which also has write rights; acceptable locally, not on a shared host.

The frontend shells out to the AWS CLI, so `aws` must be installed and on the `PATH` of the account running `next`.

### The `/ingestion` status page

The page is read-only. It lists the archive and joins each object with the desk's own parse results:

- `processed/_manifest.csv` supplies rows, date, ISIN, depository and processed time.
- `processed/validation_report.csv` supplies the flagged-row count.

Each row shows one of three states:

| State | Meaning |
|---|---|
| `ingested` | object is in the bucket and in the manifest |
| `pending` | the object exists but no matching parse is recorded yet |
| `not local` | object is in the bucket but has no file under `data/` — e.g. another machine's drop |

`not local` objects are **never** downloaded automatically. They are visible so the archive is not silently incomplete.

Two controls:

- **Refresh** bypasses the 60-second server cache.
- **Ingest now** runs the same command as the scheduled task, streaming its log, and offers a **FORCE REPROCESS** checkbox for a deliberate full re-parse.

If the bucket listing fails (wrong key, wrong bucket, no `aws`), an archive-unavailable banner appears and the local ingest button keeps working.

### Replay from the archive

`.github/workflows/ingest.yml` is a manual workflow:

1. Open **Actions** → **ingest-replay** → **Run workflow**.
2. Optionally set a `prefix` (default `raw-data/`).
3. The job downloads every object under the prefix into an empty `work/`, reparses all of it, rebuilds the DuckDB store, and publishes to MotherDuck only when `MOTHERDUCK_TOKEN` is set.

It refuses to run into a non-empty work directory, and it never deletes or modifies bucket objects. The log artifact is named `replay-log`.

Actions secrets:

```text
S3_BUCKET
S3_REGION
AWS_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY
MOTHERDUCK_TOKEN   (optional)
MD_DATABASE        (default benpos)
```

The same driver runs locally for a laptop replay:

```cmd
cd /d D:\BENPOS
set S3_BUCKET=benpos-bucket
set S3_REGION=ap-southeast-2
set WORK_ROOT=D:\BENPOS\work
python .github\scripts\cloud_ingest.py
```

`WORK_ROOT` defaults to `work` under the current directory and must be empty; the replay downloads the whole prefix into it and leaves it there for inspection.

### Guarantees to keep in mind

- The bucket is append-only: the uploader skips existing keys and no code path deletes objects.
- Deleting a local file does not delete the archive; the object simply becomes `not local`.
- `processed/` is disposable. A replay from the archive reproduces it, which is why the archive, not the Parquet, is the system of record.
