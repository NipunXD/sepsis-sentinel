# Sepsis Sentinel

**Early sepsis warning for ICUs, held to an alarm budget and validated at every hospital it runs in.**

Built on PhysioNet/CinC 2019: 40,336 real ICU stays from two hospital systems, hourly vitals and labs, Sepsis-3 onset labels.

Hospitals have run machine-learning sepsis scores for years, and most of them fail on the ward, usually not because the model is inaccurate. The alarm fires too often, so staff learn to ignore it. A printed 70% risk is not really 70%. A score built at one hospital misbehaves at the next. Sentinel is built around those three failures rather than around the model:

- **An alarm budget, not a 0.5 cut-off.** The unit agrees how many alerts per 100 bed-days it can act on, and the threshold is fitted to that number. Hours just under it get a watch flag instead of an alarm.
- **Calibrated risk.** Every score is mapped to a probability on held-out patients, and the app shows what each printed percentage actually turned out to mean.
- **Onboarding before go-live.** A model brought to a new hospital runs silently in shadow mode first. A transfer report separates the two things that break (patient ranking and threshold fit), the threshold is re-fitted on a few hundred local patients, and a second person signs off before staff see an alert.

## What it does

| | |
|---|---|
| **Ward** | 16 beds replaying real test patients hour by hour. Each bed shows vitals in monitor colours, MEWS, and calibrated sepsis risk with its trend, and turns amber (watch) or red (alert). When Sepsis-3 onset arrives the bed shows whether the alert came in time and how many hours ahead. A live gauge tracks alerts against the budget. |
| **Alerts** | A triage inbox, with a page-style toast on every new alert. Clinical staff start the sepsis bundle, mark an alert as reviewed, or dismiss it with a reason. Alerts nobody answers expire after 6 h and are counted, because expired alerts are the measurable start of alert fatigue. |
| **Patient chart** | Risk over the stay with alarm hours, alert markers and the onset window; vital-sign trends; when each lab was drawn. **Why the score is what it is**: live SHAP values from the served LightGBM for any hour you click, in plain language. A **handoff note** in SBAR format, written by Qwen3 running locally in LM Studio from the chart facts only. The facts it was given are shown beside it, and a template takes over if no model is loaded. |
| **Alarm policy** | Change the budget, the watch band, the model, or which patients the threshold is fitted on, and see the projected effect on held-out patients before anything changes. Proposals need sign-off from a different person; every version is kept. |
| **Site onboarding** | For a model trained elsewhere: does it still rank patients, does its threshold still fit the budget, and do its probabilities still hold? It then shows how many local labelled patients a re-fit needs (from 20 random draws per sample size), a preview of the chosen re-fit, and shadow-mode results so far, then proposes go-live. |
| **Evaluation** | Offline suites (discrimination, calibration, alarm budget, transfer) and a live-ward suite, with every metric shown against the threshold it has to clear. |
| **Models / Audit** | The model registry with home and away performance and what each model leans on. A hash-chained audit log of every alert response, policy change and handoff note, verified on every read. |

**Roles** (switch at the bottom left): the ICU charge nurse and the intensivist respond to alerts; clinical informatics proposes policies; the intensivist, as unit medical lead, approves them, and never their own. Permissions are enforced by the API, not just hidden in the UI.

## The demo story

1. **Hospital A, Ward.** The model it was built for runs live at a budget of 20. At the default speed an alert arrives every minute or two; open one and see why it fired.
2. **Hospital B, Ward.** The same model runs in shadow mode. B's staff see nothing, and the banner says why.
3. **Hospital B, Site onboarding.** Ranking holds up (AUROC 0.80 at home, 0.78 here) but A's threshold would fire only 9 alerts per 100 bed-days at B, 45% of the budget: the ward would go quiet and miss patients. Re-fitting on the recommended 250 local patients brings it to 18.5.
4. **As S. Rao (informatics), propose go-live. As Dr. Mehta, approve it** on Alarm policy. Hospital B goes live, and the Audit log shows each step.
5. **Hospital A, Alarm policy.** Try the model trained at B on A's patients: it over-fires, and re-fitting fixes the alert count but not the catch rate. That is the ranking loss the transfer report warns about.

## Running it

Needs Python 3.12, Node 20+ with pnpm, and on macOS `brew install libomp`. LM Studio with `qwen/qwen3-8b` is optional (for handoff notes).

**First time** (about 20 minutes, half of it the download):

```bash
make setup
```

```bash
make data
```

```bash
make train
```

```bash
make eval
```

**Every time:**

```bash
make dev
```

Open http://localhost:3100. The API is on :8100. For handoff notes from the local model, start LM Studio's server:

```bash
lms server start
```

`make reset` returns to the starting state (hospital B in shadow mode, empty audit log); restart the API after it. The ward replay itself restarts whenever the API does.

## Architecture

```mermaid
flowchart LR
  subgraph web [Next.js 15 · apps/web]
    UI[Ward · Alerts · Patient · Policy · Onboarding · Evaluation · Models · Audit]
  end
  subgraph api [FastAPI · apps/api/sentinel]
    ENG[Ward engine<br/>hourly ticks]
    POL[Policies<br/>budget fit · calibration]
    EXP[Inference + SHAP<br/>LightGBM]
    HND[Handoff notes]
    DB[(SQLite<br/>alerts · outcomes · policies · audit chain)]
  end
  ML[ml/<br/>features · training · evaluation] -->|models · results| api
  UI <-->|REST + SSE| api
  ENG --> EXP
  ENG --> DB
  POL --> DB
  HND -->|OpenAI-compatible, localhost| LMS[(LM Studio<br/>Qwen3 8B)]
```

- **Real inference.** The API loads the trained LightGBM models and scores each patient's hourly feature rows; explanations are LightGBM's exact tree SHAP (`pred_contrib`). Only calibration and test patients are loaded; training patients never reach the app.
- **Honest projections.** A policy preview is measured on patients its threshold was *not* fitted on: held-out local patients for a re-fit, or the test split otherwise.
- **Small re-fits use Platt scaling.** Isotonic regression fitted on a few hundred patients is a coarse step function that prints the same risk for most of a ward, so below 1,000 patients calibration switches to Platt, which the re-fit study shows is as accurate there.
- **The ML pipeline is the same code** as the research results below: `ml/features.py`, `ml/metrics.py` (with a utility scorer checked line-by-line against the official one) and `ml/evaluate.py`.

## Research results

The numbers the app is built on. Everything below comes from `make eval`.

### Findings

1. **Prediction works, and baselines are far behind.** LightGBM reaches hourly AUROC 0.82 / AUPRC 0.11 at hospital A and 0.84 / 0.10 at B. The positive rate is 2.2% and 1.4% of hours. The GRU is a little weaker (0.79 / 0.10 and 0.79 / 0.09). MEWS reaches 0.63 / 0.03–0.04 and qSOFA 0.56–0.58 / 0.02–0.03. Both scores are missing one component because the data has no GCS or AVPU.
2. **The 0.5 cut-off has no fixed alarm rate.** The class-weighted LightGBM cut at 0.5 fires 50 alerts per 100 bed-days at A and 37 at B. The GRU cut at 0.5 fires 23 and 17. The utility-optimal threshold, which is what Challenge entries tuned for, fires 46–77, which is 2.3–3.8× a budget of 20.
3. **With the budget fixed at 20 alerts per 100 bed-days (about 4 alerts a day on a 20-bed ICU), both models catch 51–59% of septic patients.** "Caught" means the alarm is on between 12 h before and 3 h after onset. Each caught case costs 6–11 alerts. MEWS held to the same budget catches 15–18%. The watch band, set at 3× the budget, flags another 20–32% of septic patients without counting as alarms.
4. **Temperature scaling does not calibrate these models; Platt and isotonic do.** Class weighting shifts the intercept, and a single temperature cannot undo an intercept shift. Hourly ECE is 0.17–0.19 raw and 0.16–0.17 after temperature scaling. After Platt or isotonic it is 0.002–0.003.
5. **Moving hospitals fails differently in each direction.**
   * **A → B: mostly threshold drift.** The A threshold fires only 0.3–0.6× the budget at B, so sensitivity falls from 47% to 35% for LightGBM at budget 20. Re-fitting the threshold on B patients brings back 0.04–0.12 utility for LightGBM at budgets 5–20, and the 95% bootstrap CI excludes 0 each time. After re-fitting, the A-trained LightGBM matches or beats B's own model. The A-trained GRU does lose some ranking at B (0.07–0.08 utility at budgets 20 and 40).
   * **B → A: ranking breaks and the threshold over-fires.** B's threshold fires 1.5–1.6× the budget at A for LightGBM and 2.4–5.3× for the GRU. Re-fitting restores the budget but cannot restore performance. The ranking loss is 0.12–0.26 utility; the CI excludes 0 at every budget ≥10. At budget 20, a re-fitted B model catches 25–26% of A's septic patients. A's own model catches 52%, and MEWS catches 15%.
   * In both directions, re-fitting is required to keep the budget. It recovers performance only when ranking survived the move. The B → A rows also show why utility must be read together with the alert count: no adaptation scores higher utility there, but only by firing 1.5–5× the alerts the ward agreed to.
6. **About 250–500 labelled patients from the new hospital are enough.** At budget 20 with 250 patients, the realised alert rate over 20 random draws has a 10–90% range of 14–25 per 100 bed-days. With 500 patients, LightGBM lands within about ±10% of the budget and the GRU within about ±25%. Below 100 patients the range is roughly 10–37. Probability calibration (ECE) reaches its full-data level at about 250–1,000 patients. Platt and isotonic perform about the same, so Platt's two parameters gain little at small n.

So the calibration problem is cheap to fix, as the proposal expected, but only with a few hundred labelled local patients. The fix cannot make up for a model that ranks the new population badly. B → A is that case: hospital A has more septic patients (8.8% vs 5.7%) and different measurement practice. Any site has to check its own data before it relies on a transferred score.

### Setup

| | Hospital A | Hospital B |
|---|---|---|
| ICU stays | 20,336 | 20,000 |
| Septic (Sepsis-3) | 8.8% | 5.7% |
| Median stay | 39 h | 38 h |
| Test split: bed-days / septic patients | 6,549 / 358 | 6,326 / 229 |

* **Splits.** Within each hospital, patients are split 60/20/20 into train, calibration and test, stratified by sepsis. Early stopping uses a further 10% of the training patients, so the calibration split stays untouched. Every number in this README comes from test patients.
* **Features (LightGBM, 178).** For each of the 34 measured variables: the last observed value, whether it was measured this hour, hours since the last measurement, and how often it has been ordered so far. For the 7 vitals: 6-hour mean, min, max, standard deviation and 6-hour change. Also shock index, BUN/creatinine, the number of labs in the last 6 h, age, sex, time since hospital admission and ICU length of stay. `Unit1`/`Unit2` are dropped because they encode each hospital's ward layout.
* **GRU.** A one-layer unidirectional GRU (64 units) over the same masked sequence. Its inputs are z-scored carried-forward values, masks, log hours since the last measurement, and the static fields.
* **Training.** Both models use class weighting (positive weight = negatives/positives), as most Challenge entries did. This is why their raw scores are not probabilities.
* **Calibration.** Temperature, Platt and isotonic calibration are fitted on the calibration split. Everything downstream uses isotonic.

#### Definitions

| Term | Meaning |
|---|---|
| Alert | The hourly risk crosses the threshold from below. Staying above it does not fire again. |
| Alert budget | The maximum number of alerts per 100 bed-days. The threshold is the lowest one whose alert rate on the calibration patients stays within the budget. |
| Caught | The alarm is on at some hour in [onset − 12 h, onset + 3 h], the window the Challenge utility rewards. |
| Lead time | Hours from the first alarm in that window to onset. It tops out at 12 h by construction. |
| NNA | Alerts fired per septic patient caught. |
| Watch band | Hours between the alarm threshold and the threshold a budget 3× larger would use. |
| Utility | The PhysioNet 2019 normalised utility (0 = never alarm, 1 = ideal). `metrics.py` checks the vectorised port against a line-by-line copy of the official scorer. |
| Ranking loss | Utility of the target hospital's own model minus utility of the transferred model with its threshold re-fit on the target. Both are held to the same budget. |
| Threshold loss | Utility of the transferred model with the re-fitted threshold minus utility with the source threshold. |

### Results

Full tables: [`out/table_*.md`](out/). Figures: [`figures/`](figures/).

#### Discrimination (hourly, test split, 95% patient-bootstrap CI)

| Model | Train | Test | AUROC | AUPRC |
|---|---|---|---|---|
| LightGBM | A | A | 0.822 (0.806–0.838) | 0.114 (0.097–0.136) |
| GRU | A | A | 0.790 (0.768–0.807) | 0.101 (0.087–0.122) |
| LightGBM | B | B | 0.839 (0.818–0.861) | 0.101 (0.085–0.126) |
| GRU | B | B | 0.792 (0.773–0.813) | 0.092 (0.072–0.120) |
| LightGBM | A | **B** | 0.788 (0.768–0.809) | 0.067 (0.054–0.089) |
| GRU | A | **B** | 0.721 (0.693–0.746) | 0.060 (0.049–0.086) |
| LightGBM | B | **A** | 0.719 (0.699–0.738) | 0.066 (0.058–0.082) |
| GRU | B | **A** | 0.669 (0.640–0.691) | 0.046 (0.040–0.054) |
| MEWS (no AVPU) | – | A / B | 0.632 / 0.629 | 0.037 / 0.030 |
| qSOFA (no GCS) | – | A / B | 0.581 / 0.563 | 0.027 / 0.017 |

#### Operating points at the home hospital (budget 20 alerts / 100 bed-days)

| Method | Test | Alerts /100 bd | Caught | Median lead | NNA | Utility |
|---|---|---|---|---|---|---|
| qSOFA ≥ 2 | A | 56.7 | 28% | 6 h | 37.5 | 0.020 |
| MEWS ≥ 5 | A | 30.8 | 30% | 5 h | 18.5 | 0.049 |
| MEWS within budget (≥ 6) | A | 11.2 | 15% | 3 h | 13.3 | 0.023 |
| LightGBM, uncalibrated @0.5 | A | 49.9 | 77% | 12 h | 11.8 | 0.393 |
| LightGBM, utility-optimal | A | 76.6 | 87% | 12 h | 16.1 | 0.428 |
| **LightGBM, budget 20** | A | 19.2 | 52% | 12 h | 6.7 | 0.298 |
| **GRU, budget 20** | A | 18.4 | 53% | 12 h | 6.4 | 0.341 |
| qSOFA ≥ 2 | B | 36.6 | 28% | 4 h | 36.7 | 0.009 |
| MEWS ≥ 5 | B | 23.4 | 32% | 3.5 h | 20.0 | 0.063 |
| LightGBM, uncalibrated @0.5 | B | 36.9 | 72% | 6 h | 14.2 | 0.289 |
| **LightGBM, budget 20** | B | 20.2 | 51% | 6 h | 10.9 | 0.189 |
| **GRU, budget 20** | B | 21.3 | 59% | 8 h | 10.1 | 0.281 |

The utility score rewards extra alerts, because a false alarm costs only 0.05. So the unconstrained rows score higher utility by firing 2–4× the alerts. The budget is what makes that cost visible. The tight-budget trade-off appears in [`figures/budget_curves.png`](figures/budget_curves.png) and in `out/table_ops_budgets.md` (budgets 5, 10, 20 and 40).

![Sensitivity against alert burden](figures/budget_curves.png)

#### Calibration

| | Hourly ECE, raw | temperature | Platt | isotonic |
|---|---|---|---|---|
| LightGBM A→A | 0.186 | 0.170 | 0.003 | 0.003 |
| GRU A→A | 0.166 | 0.161 | 0.003 | 0.002 |

Across hospitals, isotonic calibration fitted at the source becomes less reliable, and recalibrating on the target fixes it:

| | Source isotonic | Target isotonic (full calibration split) |
|---|---|---|
| LightGBM B→A | 0.0067 | 0.0026 |
| GRU B→A | 0.0203 | 0.0016 |
| GRU A→B | 0.0041 | 0.0011 |
| LightGBM A→B | 0.0020 | 0.0020 |

![Cross-site reliability](figures/reliability_crosssite.png)

#### Moving hospitals: decomposition at budget 20

| Model | Move | Own model | Re-fit threshold | No adaptation | Ranking loss (95% CI) | Threshold loss (95% CI) | Alerts without adaptation |
|---|---|---|---|---|---|---|---|
| LightGBM | A→B | 0.189 | 0.245 | 0.199 | −0.056 (−0.105, −0.006) | 0.046 (0.019, 0.077) | 9.9 (0.49× budget) |
| GRU | A→B | 0.281 | 0.208 | 0.209 | 0.074 (0.027, 0.114) | −0.001 (−0.021, 0.019) | 7.6 (0.38×) |
| LightGBM | B→A | 0.298 | 0.075 | 0.107 | 0.223 (0.191, 0.256) | −0.033 (−0.045, −0.022) | 31.5 (1.58×) |
| GRU | B→A | 0.341 | 0.079 | 0.162 | 0.262 (0.209, 0.307) | −0.083 (−0.125, −0.035) | 70.6 (3.53×) |

A negative threshold loss means the source threshold buys utility by going over budget. The CIs resample test patients only. They hold the trained models and thresholds fixed, so they understate the total variance. Budgets 5, 10 and 40 are in `out/table_decomp*.md`.

#### How many labelled local patients does re-fitting need? (budget 20, 20 random draws per size)

| n target patients | 25 | 50 | 100 | 250 | 500 | 1,000 | all (~4,000) |
|---|---|---|---|---|---|---|---|
| LightGBM A→B, alerts 10–90% | 11–33 | 16–33 | 16–28 | 16–24 | 19–21 | 19–21 | 19.9 |
| LightGBM B→A, alerts 10–90% | 12–29 | 11–31 | 16–24 | 16–23 | 18–22 | 18–22 | 20.2 |
| GRU B→A, alerts 10–90% | 10–35 | 13–37 | 13–35 | 14–25 | 17–25 | 17–21 | 19.0 |
| LightGBM A→B, ECE (Platt) | 0.013 | 0.008 | 0.005 | 0.005 | 0.003 | 0.002 | 0.001 |

Without adaptation the same deployments run at 9.9, 31.5 and 70.6 alerts.

![Recalibration sample size](figures/recalibration_n.png)

## Limitations

* The test sets hold 229–358 septic patients, so sensitivity at a single budget has a standard error of about ±3 percentage points.
* Both models use one training seed and default-ish hyperparameters. A GRU trained with a different seed scored a few points higher in validation AUPRC at hospital B. The cross-site story does not depend on this (both models show it), but the LightGBM-vs-GRU ordering at a single budget is not reliable.
* Septic stays in the public data are cut off shortly after onset, and the hourly labels are shifted 6 h early by design. Alert rates per bed-day are therefore measured on shortened septic stays, as in the Challenge itself.
* MEWS and qSOFA are each missing one component (AVPU and GCS are not recorded), which handicaps them.
* An alert is a rising edge with no snooze period. A real deployment would suppress repeat alerts for a few hours, which would lower every alert rate by a similar factor.
* Lead time is capped at 12 h because "caught" uses the Challenge window.
* "Hours in ICU" is one of the models' strongest features, partly as a dataset artefact: septic stays in the public data end shortly after onset. The patient chart flags it when it appears among the drivers.
* The demo roles have no passwords; the role switcher is for showing permissions, not for security.
* The ward replays recorded patients. The model sees exactly what it would have seen live (features are causal), but no clinician actually acted on these alerts.

## Files

| Path | Purpose |
|---|---|
| `ml/download.py` | Fetch the data from PhysioNet's AWS open-data mirror |
| `ml/features.py` | Loading, patient-level splits, 178 causal features, MEWS / qSOFA |
| `ml/train.py`, `ml/gru.py` | LightGBM and GRU training (separate processes: their OpenMP runtimes clash on macOS) |
| `ml/metrics.py` | Challenge utility, alert counting, calibrators, self-check |
| `ml/evaluate.py` | Every table and figure below, plus `out/evidence.json` and `out/results_data.json` for the app |
| `apps/api/sentinel/` | `store` (data, models, SHAP), `policy` (budget fit, calibration), `engine` (ward replay), `db` (SQLite + audit chain), `handoff` (local LLM), `main` (routes) |
| `apps/web/src/` | Next.js app: `app/*` pages, `components/` shell, primitives and SVG charts |
| `figures/`, `out/table_*.md` | Offline figures and full result tables |
| `train.log`, `evaluate.log` | Logs of the runs behind these numbers |

## Team

Built by Nipun Arora and Saamarthya Raj as the AI in Healthcare course project at Bennett University, guided by Dr. Priyanka Gupta.
