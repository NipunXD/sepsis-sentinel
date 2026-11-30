"""SBAR handoff note for a flagged patient, written by a local model from the chart and nothing else.

Uses LM Studio's OpenAI-compatible server on this machine. If it is not running, a deterministic
template writes the same facts, so the feature never depends on a model being loaded.
"""
import os
import re

import httpx

LMSTUDIO = os.environ.get("SENTINEL_LLM_URL", "http://127.0.0.1:1234/v1")
MODEL = os.environ.get("SENTINEL_LLM_MODEL", "qwen/qwen3-8b")

SYSTEM = """You write ICU handoff notes in SBAR format (Situation, Background, Assessment, Recommendation).
Use only the facts in the chart summary you are given. Do not invent diagnoses, medications, history or values.
The sepsis risk comes from a decision-support model; describe it as a model estimate, not a diagnosis.
Never state that sepsis, infection or shock is present or absent. Call the threshold the "alarm threshold".
Recommendations must be things a clinician would check or consider (for example lactate, cultures, fluid status,
source review), phrased as considerations, never as orders. Keep it under 170 words. Plain text, four labelled lines."""


def facts(chart):
    v, d = chart["latest"], chart["demographics"]
    lines = [
        f"Patient: {d['age']}{d['sex']}, bed {chart['bed']}, ICU hour {chart['hour'] + 1}.",
        f"Latest vitals: HR {v['hr']}, MAP {v['map']}, SBP {v['sbp']}, RR {v['rr']}, SpO2 {v['spo2']}%, temp {v['temp']} C. MEWS {chart['mews']}.",
        f"6 h change: HR {chart['delta']['hr']:+}, MAP {chart['delta']['map']:+}, RR {chart['delta']['rr']:+}." if chart["delta"] else "",
        "Recent labs: " + ("; ".join(f"{l['label']} {l['value']} (hour {l['hour'] + 1})" for l in chart["recent_labs"]) or "none drawn in the last 24 h") + ".",
        f"Sepsis model estimate: {100 * chart['risk']:.1f}% this hour (alarm threshold {100 * chart['threshold_p']:.1f}%), state: {chart['state']}.",
        "Main drivers of the estimate: " + ("; ".join(f"{x['label']} = {x['value']}" for x in chart["drivers"]) or "none") + ".",
        f"Alerts this stay: {chart['n_alerts']}.",
    ]
    return "\n".join(l for l in lines if l)


def template(chart):
    v, d = chart["latest"], chart["demographics"]
    drivers = ", ".join(x["label"].lower() for x in chart["drivers"][:3]) or "no single dominant factor"
    labs = "; ".join(f"{l['label']} {l['value']}" for l in chart["recent_labs"][:4]) or "no labs in the last 24 h"
    return (f"S: {d['age']}{d['sex']} in bed {chart['bed']}, ICU hour {chart['hour'] + 1}. Sepsis model estimate {100 * chart['risk']:.1f}% "
            f"({chart['state']}; alarm threshold {100 * chart['threshold_p']:.1f}%).\n"
            f"B: {chart['n_alerts']} alert(s) this stay. Recent labs: {labs}.\n"
            f"A: HR {v['hr']}, MAP {v['map']}, RR {v['rr']}, SpO2 {v['spo2']}%, T {v['temp']} C, MEWS {chart['mews']}. "
            f"Estimate driven mainly by {drivers}.\n"
            "R: Consider bedside review for infection source, lactate if not recent, cultures before any antibiotics, "
            "and fluid status; reassess in 1 h.")


async def write_note(chart):
    prompt = facts(chart) + "\n\nWrite the SBAR handoff note. /no_think"
    try:
        async with httpx.AsyncClient(timeout=90) as c:
            r = await c.post(f"{LMSTUDIO}/chat/completions", json={
                "model": MODEL, "temperature": 0.2, "max_tokens": 600,
                "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]})
            r.raise_for_status()
            text = r.json()["choices"][0]["message"]["content"]
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
        if not text:
            raise ValueError("empty completion")
        return {"note": text, "source": f"{MODEL} via LM Studio (local)", "facts": facts(chart)}
    except Exception as e:  # model not loaded, server down, timeout: fall back, and say so
        return {"note": template(chart), "source": f"template (local model unavailable: {type(e).__name__})", "facts": facts(chart)}
