# Google Cloud Batch Spot Runner for Ububall Ballistic NN

Stateless horizontal shard-generation suite pairing cheap **Google Cloud Batch Spot High-CPU VMs** (`c4a-highcpu` ARM64 or `c4-highcpu` x86_64) with **local RTX 4090 `bf16` PyTorch training**.

## 1. Account & Quota Checklist (Do Once)

1. **Install Google Cloud SDK (`gcloud`)** on Windows and authenticate:
   ```powershell
   gcloud auth login
   ```
2. **Unlock Spot vCPU Quotas While Keeping Your $300 Credit**:
   - Un-upgraded Free Trial accounts block quota changes and cap regional Compute Engine vCPUs (~8 vCPUs/region).
   - In **Google Cloud Console → Billing**, click **Upgrade** to a Paid Billing Account, then immediately create a **$5–$10 Budget Alert** under **Billing → Budgets & alerts**. Per Google Cloud's Free Trial terms, your remaining **$300 Welcome credit stays active for the full 90-day window** while unlocking 64–128+ Spot vCPUs.
   - *(If you prefer staying un-upgraded first, set `-Tasks 2 -MachineType c4a-highcpu-4` for 8 vCPUs in `us-central1`.)*
3. **Run the Idempotent Setup Script**:
   ```powershell
   pwsh scripts/cloud-nn-setup.ps1 -ProjectId "<your-project-id>"
   ```

## 2. Canary Verification (< $0.10 of Credit, ~3 Minutes)

```powershell
pwsh scripts/cloud-nn-run.ps1 `
  -ProjectId "<your-project-id>" `
  -RunId "canary-v3" `
  -BuildImage `
  -Tasks 2 `
  -MatchesPerTask 32 `
  -MachineType "c4a-highcpu-4" `
  -Epochs 5 `
  -TrainAfterDownload
```

## 3. Full 40,000-Match Custom Ballistic Production Run (~5 Hours on 128 Spot vCPUs, ~$14.71 Credit)

```powershell
# Gen-1 (heuristic mixed teacher across all 8 Custom Game families)
pwsh scripts/cloud-nn-run.ps1 `
  -ProjectId "<your-project-id>" `
  -RunId "m5-v3-gen1" `
  -Tasks 8 `
  -MatchesPerTask 5000 `
  -Seed 100001 `
  -Mode "custom-v3" `
  -Preset "mixed" `
  -MachineType "c4a-highcpu-16" `
  -TrainAfterDownload

# Optional Gen-2 (self-play / hybrid Ballistic teacher distillation on disjoint seeds 200001+)
pwsh scripts/cloud-nn-run.ps1 `
  -ProjectId "<your-project-id>" `
  -RunId "m5-v3-gen2" `
  -Tasks 8 `
  -MatchesPerTask 5000 `
  -Seed 200001 `
  -Mode "custom-v3" `
  -Preset "strong" `
  -TeacherWeights "web/assets/ububall-net-custom.bin" `
  -MachineType "c4a-highcpu-16" `
  -TrainAfterDownload
```

## 4. Zero Idle Cost Guarantee

- **Compute**: Cloud Batch tears down every Spot VM the instant its task exits. Idle compute cost = **$0.00/mo**.
- **Storage**: `cloud/nn-batch/lifecycle-3d.json` + `--soft-delete-duration=0` automatically purges `gs://<bucket>/runs/*` objects older than 3 days, and `us-central1` includes **5 GB-months** storage + **100 GB/month** North America download egress in Always Free.
