---
name: axolotl-finetune
description: "Fine-tune open LLMs with Axolotl YAML configs (LoRA, QLoRA, full) on the stack's GPU container."
metadata:
  openclaw:
    emoji: "🦎"
---

# Axolotl: LLM Fine-Tuning

Axolotl runs in the `axolotl` container (GPU required). Training is driven by one YAML
config. `HF_TOKEN` in `.env` gives access to gated base models.

## Minimal QLoRA config

```yaml
base_model: meta-llama/Llama-3.1-8B-Instruct
load_in_4bit: true
adapter: qlora
lora_r: 16
lora_alpha: 32
lora_dropout: 0.05
lora_target_linear: true
datasets:
  - path: data/train.jsonl
    type: chat_template
sequence_len: 4096
micro_batch_size: 2
gradient_accumulation_steps: 4
num_epochs: 2
learning_rate: 0.0002
output_dir: ./outputs/my-lora
```

## Run

```bash
docker compose exec axolotl axolotl preprocess config.yml   # tokenize once, catch data errors early
docker compose exec axolotl axolotl train config.yml
docker compose exec axolotl axolotl merge-lora config.yml --lora-model-dir ./outputs/my-lora
```

## Tips
- Start with a few hundred examples and one epoch to validate the pipeline before a long run.
- Watch GPU memory: lower `micro_batch_size` or `sequence_len` on OOM.
- Keep evaluation data separate from training data.
