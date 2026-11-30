"""Sepsis Sentinel backend. The ML pipeline in ml/ (features, metrics) is imported directly."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "ml"))
