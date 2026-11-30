PY := .venv/bin/python

.PHONY: help setup data train eval api web dev reset typecheck

help:  ## list targets
	@grep -E '^[a-z]+:.*##' Makefile | sed 's/:.*## /\t/'

setup:  ## Python and web dependencies
	uv venv --python 3.12 .venv && uv pip install --python .venv -r requirements.txt
	pnpm --dir apps/web install

data:  ## download PhysioNet 2019 (about 10 min) and build the hourly table
	$(PY) ml/download.py && $(PY) ml/features.py

train:  ## LightGBM and GRU for each hospital (separate processes: their OpenMP runtimes clash)
	$(PY) ml/train.py lgbm && $(PY) ml/train.py gru

eval:  ## every offline table and figure, plus the data the app reads
	cd ml && ../$(PY) evaluate.py

api:  ## FastAPI on :8100
	.venv/bin/uvicorn sentinel.main:app --port 8100 --app-dir apps/api

web:  ## Next.js on :3100
	pnpm --dir apps/web dev

dev:  ## API and web together
	$(MAKE) -j2 api web

reset:  ## fresh demo: hospital B back in shadow mode, empty audit log (restart the API after)
	rm -f data/sentinel.db

typecheck:  ## web types
	pnpm --dir apps/web typecheck
