---
name: minio-storage
description: "Upload, download, and manage files in the stack's S3-compatible object storage at {{MINIO_HOST}}:{{MINIO_PORT}}."
metadata:
  openclaw:
    emoji: "📦"
---

# Object Storage Skill

S3-compatible object storage is available at `http://{{MINIO_HOST}}:{{MINIO_PORT}}` within the Docker network, with a web console at `http://{{MINIO_HOST}}:{{MINIO_CONSOLE_PORT}}`. The server is RustFS, which speaks the S3 API, so any S3 client or SDK works. Use the AWS CLI or curl below; MinIO's `mc` client is no longer distributed.

## AWS CLI Setup

Install it once if `aws` isn't on the PATH (`pip install awscli`), then point it at the stack:

```bash
export AWS_ACCESS_KEY_ID="$MINIO_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$MINIO_SECRET_KEY"
export AWS_DEFAULT_REGION=us-east-1
S3="aws --endpoint-url http://{{MINIO_HOST}}:{{MINIO_PORT}}"
```

## Bucket Operations

```bash
# Create a new bucket
$S3 s3 mb s3://my-bucket

# List all buckets
$S3 s3 ls

# List contents of a bucket
$S3 s3 ls s3://my-bucket --recursive

# Remove an empty bucket
$S3 s3 rb s3://my-bucket
```

## Uploading Files

```bash
# Upload a single file
$S3 s3 cp /data/output/report.pdf s3://my-bucket/reports/report.pdf

# Upload a directory recursively
$S3 s3 cp --recursive /data/output/images/ s3://my-bucket/images/

# Upload with a content type and metadata
$S3 s3 cp /data/output/report.pdf s3://my-bucket/reports/report.pdf \
  --content-type application/pdf --metadata source=openclaw
```

## Downloading Files

```bash
# Download a single file
$S3 s3 cp s3://my-bucket/reports/report.pdf /data/input/report.pdf

# Download a directory recursively
$S3 s3 cp --recursive s3://my-bucket/images/ /data/input/images/

# Stream file content to stdout
$S3 s3 cp s3://my-bucket/data/config.json -

# Keep a local directory in sync with a bucket prefix
$S3 s3 sync /data/output/site/ s3://my-bucket/site/
```

## Using curl with the S3 API

Without the AWS CLI, curl (7.75+) signs requests itself. RustFS also requires an `x-amz-content-sha256` header, which curl only adds by itself from 8.2, so the examples send it. S3 rejects plain `--user` basic auth; `--aws-sigv4` is what makes it work:

```bash
SIGN=(--aws-sigv4 "aws:amz:us-east-1:s3" --user "$MINIO_ACCESS_KEY:$MINIO_SECRET_KEY" -H "x-amz-content-sha256: UNSIGNED-PAYLOAD")

# Create a bucket
curl -fsS -X PUT "${SIGN[@]}" "http://{{MINIO_HOST}}:{{MINIO_PORT}}/my-bucket"

# Upload a file
curl -fsS -X PUT "${SIGN[@]}" -H "Content-Type: text/plain" \
  --data-binary @/data/output/myfile.txt \
  "http://{{MINIO_HOST}}:{{MINIO_PORT}}/my-bucket/myfile.txt"

# Download a file
curl -fsS "${SIGN[@]}" -o /data/input/myfile.txt \
  "http://{{MINIO_HOST}}:{{MINIO_PORT}}/my-bucket/myfile.txt"
```

## Presigned URLs

Share a file without sharing keys or making the bucket public:

```bash
# A download link valid for 7 days (the maximum)
$S3 s3 presign s3://my-bucket/reports/report.pdf --expires-in 604800
```

A presigned URL names the host it was signed for. Links signed for `{{MINIO_HOST}}` only work inside the Docker network; to share outside, sign against the public address (`--endpoint-url https://...`).

## Bucket Policy

```bash
# Public read for one bucket
$S3 s3api put-bucket-policy --bucket my-bucket --policy '{
  "Version": "2012-10-17",
  "Statement": [{"Effect": "Allow", "Principal": "*", "Action": ["s3:GetObject"],
                 "Resource": ["arn:aws:s3:::my-bucket/*"]}]
}'

# Remove it again
$S3 s3api delete-bucket-policy --bucket my-bucket
```

## Bucket Naming Conventions

- `openclaw-data` — general data storage
- `openclaw-uploads` — user file uploads
- `openclaw-artifacts` — build/generation artifacts
- `openclaw-backups` — scheduled backup snapshots
- `openclaw-media` — media files (images, video, audio)

## Tips for AI Agents

- Export the `AWS_*` variables above before any `aws` command; the CLI reads them for every call.
- Prefer presigned URLs over public buckets when sharing files.
- Set `--content-type` on upload so files are served correctly when downloaded.
- The CLI switches to multipart upload for large files on its own.
- Check storage health at `http://{{MINIO_HOST}}:{{MINIO_PORT}}/health`.
- Read keys from `$MINIO_ACCESS_KEY` and `$MINIO_SECRET_KEY`; never hard-code them.
