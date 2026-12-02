#!/usr/bin/env bash
set -euo pipefail

# Cloud Batch automatically injects BATCH_TASK_INDEX and BATCH_TASK_COUNT (default to 0 / 1 locally)
TASK_INDEX="${BATCH_TASK_INDEX:-${CLOUD_RUN_TASK_INDEX:-0}}"
TASK_COUNT="${BATCH_TASK_COUNT:-${CLOUD_RUN_TASK_COUNT:-1}}"
TASK_TAG=$(printf "t%03d" "${TASK_INDEX}")

RUN_ID="${UBUBALL_RUN_ID:-manual-run}"
DEST_ROOT="${UBUBALL_GCS_MOUNT:-/mnt/disks/shards}"
DEST_DIR="${DEST_ROOT}/runs/${RUN_ID}"
WORK_DIR="/tmp/ububall-shards-${TASK_TAG}"

rm -rf "${WORK_DIR}"
mkdir -p "${WORK_DIR}" "${DEST_DIR}"

echo "[ububall-batch] Starting task ${TASK_INDEX}/${TASK_COUNT} (${TASK_TAG}) -> ${DEST_DIR}"

# Forward all CLI flags (--matches, --seed, --mode, --preset, --turns, --threads, etc.) to nn-generate.cjs
node /app/scripts/nn-generate.cjs \
  --task-index "${TASK_INDEX}" \
  --task-count "${TASK_COUNT}" \
  --out "${WORK_DIR}" \
  "$@"

echo "[ububall-batch] Compressing binary shards with zstd -3..."
shopt -s nullglob
for bin_file in "${WORK_DIR}"/*.bin; do
  zstd -3 -q --rm "${bin_file}" -o "${bin_file}.zst"
done

# Copy compressed shards first, then write manifest_${TASK_TAG}.json last as an atomic completion marker
for zst_file in "${WORK_DIR}"/*.bin.zst; do
  cp -f "${zst_file}" "${DEST_DIR}/$(basename "${zst_file}")"
done
for manifest_file in "${WORK_DIR}"/manifest*.json; do
  cp -f "${manifest_file}" "${DEST_DIR}/$(basename "${manifest_file}")"
done

rm -rf "${WORK_DIR}"
echo "[ububall-batch] Completed task ${TASK_INDEX}/${TASK_COUNT} cleanly."
