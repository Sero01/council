# Inbox Firewall Demo

Static, mock-only visualization backed by the real test-set predictions and
ablation results.

```bash
python3 demo/export_data.py
python3 -m http.server 8000 --directory demo
```

Open `http://localhost:8000`.

The demo never connects to an inbox and has no mutation APIs. `data.json` is
generated from the synthetic corpus, `RulesRouter`, `eval_harness.py`, and
`ablations.py`.
