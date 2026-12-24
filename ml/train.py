"""PELATIH 3 JURI ML (mode bayangan) untuk MEME INTELLIGENCE.

Jalan sebagai cron di Railway tiap malam, lalu berhenti sendiri:
1. Ambil data latih dari web: GET {SITE_URL}/api/ml/samples (paket data saat sinyal, foto data pasar semua koin lulus, dan hasil 24 jam).
2. Pakai hanya koin yang hasilnya sudah jelas. Target: 1 = kena TP +50% sebelum SL -30% / rug dalam 24 jam.
3. Uji jujur: latih di 75% koin terlama, uji di 25% koin terbaru (tidak ikut dilatih).
4. Latih ulang ketiganya dari SEMUA data, lalu kirim model ke web: POST {SITE_URL}/api/ml/models (kunci ML_TOKEN).
   Web menghitung ulang contoh pemeriksaan dan menolak model kalau hitungannya berbeda.

Juri hanya menilai. Tidak ada yang membeli atau mengubah label.
"""
import json
import math
import os
import sys
import time
import urllib.request

import lightgbm as lgb
import numpy as np
import sklearn
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression

WEIGHTS = {"lgbm": 0.5, "rf": 0.3, "lr": 0.2}  # sama dengan src/ml-jury.js
MIN_ROWS = int(os.environ.get("ML_MIN_ROWS", "30"))
# Catatan koin bersinyal diberi bobot lebih besar supaya foto semua koin lulus (yang jauh lebih banyak dan kebanyakan gagal)
# tidak menenggelamkannya: bobot sinyal = jumlah catatan lulus / jumlah catatan sinyal, jadi kedua kelompok sama berat.
# Batas 1-10. ML_SIGNAL_WEIGHT mengganti angka otomatis ini.
MAX_SIGNAL_WEIGHT = 10.0
SEED = 42


BIG = 1.7976931348623157e308


def fin(x):
    """Ambang tak hingga (sklearn memakai inf untuk memisah data kosong) ditulis sebagai angka terbesar, supaya JSON sah."""
    x = float(x)
    if math.isinf(x):
        return BIG if x > 0 else -BIG
    return x


def log(*a):
    print(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), *a, flush=True)


def http(url, data=None, token=None, timeout=120):
    headers = {"user-agent": "meme-intelligence-ml-trainer", "accept": "application/json"}
    body = None
    if data is not None:
        body = json.dumps(data, allow_nan=False).encode()
        headers["content-type"] = "application/json"
    if token:
        headers["x-ml-token"] = token
    req = urllib.request.Request(url, data=body, headers=headers, method="POST" if body else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode() or "{}") | {"http_status": e.code}


MARKET_MIN_MCAP, MARKET_MAX_MCAP = 3000, 10e6


def excluded(r):
    if r.get("excluded"):
        return True
    mc = r.get("mcap")
    return mc is not None and (mc < MARKET_MIN_MCAP or mc > MARKET_MAX_MCAP)


def dataset(d):
    # sampel = koin bersinyal (data lengkap), sampel_lulus = foto data pasar semua koin lulus (fitur dari_sinyal membedakan)
    # Foto koin lulus yang sudah mati saat difoto (MC < $3K) atau MC janggal (> $10 juta) tidak ikut dilatih
    lulus = [r for r in (d.get("sampel_lulus") or []) if not excluded(r)]
    allrows = list(d["sampel"]) + lulus
    rows = [r for r in allrows if r.get("label") in ("tp", "sl", "none")]
    rows.sort(key=lambda r: r["sampled_at"])
    X = np.array([[np.nan if v is None else float(v) for v in r["features"]] for r in rows], dtype=float).reshape(len(rows), len(d["feature_names"]))
    y = np.array([1 if r["label"] == "tp" else 0 for r in rows], dtype=int)
    return rows, X, y


# ---------- tiga juri ----------
def signal_weights(sig):
    n_sig, n_mkt = int(sig.sum()), int((~sig).sum())
    env = os.environ.get("ML_SIGNAL_WEIGHT")
    if env:
        w = float(env)
    else:
        w = n_mkt / n_sig if n_sig else 1.0
    w = min(MAX_SIGNAL_WEIGHT, max(1.0, w))
    return np.where(sig, w, 1.0), w


def fit_lgbm(X, y, sw=None):
    m = lgb.LGBMClassifier(
        n_estimators=150, learning_rate=0.05, num_leaves=7, max_depth=3,
        min_child_samples=max(5, len(y) // 20), subsample=0.8, subsample_freq=1,
        colsample_bytree=0.8, reg_lambda=1.0, random_state=SEED, verbose=-1, n_jobs=1,
    )
    m.fit(X, y, sample_weight=sw)
    return m


def fit_rf(X, y, sw=None):
    m = RandomForestClassifier(n_estimators=200, max_depth=5, min_samples_leaf=5, random_state=SEED, n_jobs=1)
    m.fit(X, y, sample_weight=sw)
    return m


def fit_lr(X, y, sw=None):
    med = np.nanmedian(np.where(np.isnan(X).all(axis=0, keepdims=True), 0.0, X), axis=0)
    med = np.where(np.isnan(med), 0.0, med)
    Xi = np.where(np.isnan(X), med, X)
    mean = Xi.mean(axis=0)
    scale = Xi.std(axis=0)
    scale = np.where(scale == 0, 1.0, scale)
    m = LogisticRegression(alpha=1 / 0.3, max_iter=5000)
    m.fit((Xi - mean) / scale, y, sample_weight=sw)
    return {"model": m, "medians": med, "mean": mean, "scale": scale}


def lr_proba(lr, X):
    Xi = np.where(np.isnan(X), lr["medians"], X)
    return lr["model"].predict_proba((Xi - lr["mean"]) / lr["scale"])[:, 1]


def fit_all(X, y, sw=None):
    return {"lgbm": fit_lgbm(X, y, sw), "rf": fit_rf(X, y, sw), "lr": fit_lr(X, y, sw)}


def proba_all(models, X):
    return {
        "lgbm": models["lgbm"].predict_proba(X)[:, 1],
        "rf": models["rf"].predict_proba(X)[:, 1],
        "lr": lr_proba(models["lr"], X),
    }


def combo(p):
    w = sum(WEIGHTS.values())
    return sum(WEIGHTS[k] * p[k] for k in WEIGHTS) / w


# ---------- ubah ke bentuk sederhana untuk web ----------
MISSING = {"None": 0, "Zero": 1, "NaN": 2}


def export_lgbm(m):
    trees = []
    for info in m.booster_.dump_model()["tree_info"]:
        nodes = []

        def walk(n):
            i = len(nodes)
            nodes.append(None)
            if "leaf_value" in n:
                nodes[i] = {"leaf": True, "value": n["leaf_value"]}
                return i
            if n.get("decision_type") != "<=":
                raise ValueError("decision_type " + str(n.get("decision_type")))
            node = {"leaf": False, "feature": n["split_feature"], "threshold": n["threshold"],
                    "default_left": 1 if n["default_left"] else 0, "missing": MISSING[n["missing_type"]]}
            nodes[i] = node
            node["left"] = walk(n["left_child"])
            node["right"] = walk(n["right_child"])
            return i

        walk(info["tree_structure"])
        trees.append({
            "feature": [0 if n["leaf"] else n["feature"] for n in nodes],
            "threshold": [0 if n["leaf"] else fin(n["threshold"]) for n in nodes],
            "default_left": [0 if n["leaf"] else n["default_left"] for n in nodes],
            "missing": [0 if n["leaf"] else n["missing"] for n in nodes],
            "left": [-1 if n["leaf"] else n["left"] for n in nodes],
            "right": [-1 if n["leaf"] else n["right"] for n in nodes],
            "value": [n["value"] if n["leaf"] else 0 for n in nodes],
        })
    return {"trees": trees}


def export_rf(m):
    pos = list(m.classes_).index(1)
    trees = []
    for est in m.estimators_:
        t = est.tree_
        v = t.value[:, 0, :]
        tot = v.sum(axis=1)
        prob = np.where(tot > 0, v[:, pos] / np.where(tot > 0, tot, 1), 0.0)
        ml = getattr(t, "missing_go_to_left", None)
        trees.append({
            "feature": [int(f) if f >= 0 else 0 for f in t.feature],
            "threshold": [fin(x) for x in t.threshold],
            "left": [int(x) for x in t.children_left],
            "right": [int(x) for x in t.children_right],
            "missing_left": [int(x) for x in ml] if ml is not None else [0] * t.node_count,
            "value": [float(x) for x in prob],
        })
    return {"trees": trees}


def export_lr(lr):
    return {
        "medians": [float(x) for x in lr["medians"]],
        "mean": [float(x) for x in lr["mean"]],
        "scale": [float(x) for x in lr["scale"]],
        "coef": [float(x) for x in lr["model"].coef_[0]],
        "intercept": float(lr["model"].intercept_[0]),
    }


def score(p, y):
    out = {}
    for k in list(WEIGHTS) + ["combo"]:
        pk = p[k]
        acc = float(np.mean((pk >= 0.5) == (y == 1)))
        brier = float(np.mean((pk - y) ** 2))
        out[k] = {"acc": acc, "brier": brier}
    out["n"] = int(len(y))
    out["base_tp"] = float(np.mean(y)) if len(y) else None
    return out


def main():
    site = (os.environ.get("SITE_URL") or "").rstrip("/")
    token = os.environ.get("ML_TOKEN") or ""
    if not site or not token:
        log("SITE_URL dan ML_TOKEN wajib diisi")
        return 1
    d = http(site + "/api/ml/samples")
    rows, X, y = dataset(d)
    pos = int(y.sum())
    sig = np.array([r.get("kind", "sinyal") == "sinyal" for r in rows], dtype=bool)
    log(f"data: {len(rows)} catatan sudah ada hasil ({int(sig.sum())} sinyal, {int((~sig).sum())} semua koin lulus), {pos} kena TP, fitur {X.shape[1]} (versi {d['feature_version']})")
    if len(rows) < MIN_ROWS or pos < 3 or len(rows) - pos < 3:
        log(f"belum cukup (minimal {MIN_ROWS} koin dan masing-masing hasil minimal 3). Tidak ada model baru.")
        return 0

    # Uji jujur: 25% koin terbaru disisihkan
    cut = max(1, min(len(rows) - 10, int(len(rows) * 0.75)))
    holdout = None
    holdout_sinyal = None
    if len(rows) - cut >= 10 and 0 < y[:cut].sum() < cut:
        tm = fit_all(X[:cut], y[:cut], signal_weights(sig[:cut])[0])
        p = proba_all(tm, X[cut:])
        p["combo"] = combo(p)
        holdout = score(p, y[cut:])
        log("uji di catatan terbaru:", json.dumps(holdout))
        # Yang paling penting: skor khusus koin bersinyal detektor di bagian uji
        m = sig[cut:]
        if m.sum() >= 5:
            holdout_sinyal = score({k: v[m] for k, v in p.items()}, y[cut:][m])
            log("uji khusus koin bersinyal:", json.dumps(holdout_sinyal))

    sw, w_sig = signal_weights(sig)
    log(f"bobot catatan sinyal: {w_sig:.2f} (catatan semua koin lulus: 1)")
    models = fit_all(X, y, sw)
    p_all = proba_all(models, X)
    # Contoh pemeriksaan: web harus menghitung angka yang sama persis
    idx = sorted(set(list(range(min(10, len(rows)))) + list(np.argsort(-np.isnan(X).sum(axis=1))[:10])
                     + [int(i) for i in np.where(~sig)[0][:5]]))
    checks = [{"x": [None if math.isnan(v) else float(v) for v in X[i]],
               "lgbm": float(p_all["lgbm"][i]), "rf": float(p_all["rf"][i]), "lr": float(p_all["lr"][i])} for i in idx]
    model = {
        "feature_version": d["feature_version"],
        "feature_names": d["feature_names"],
        "trained_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "rows": len(rows), "positives": pos,
        "label": "1 = MC naik +50% lebih dulu daripada turun -30% / rug dalam 24 jam",
        "holdout": holdout,
        "holdout_sinyal": holdout_sinyal,
        "rows_sinyal": int(sig.sum()),
        "signal_weight": w_sig,
        "versions": {"lightgbm": lgb.__version__, "sklearn": sklearn.__version__, "numpy": np.__version__},
        "lgbm": export_lgbm(models["lgbm"]),
        "rf": export_rf(models["rf"]),
        "lr": export_lr(models["lr"]),
        "checks": checks,
    }
    if os.environ.get("ML_DRY_RUN"):
        with open(os.environ["ML_DRY_RUN"], "w") as f:
            json.dump(model, f)
        log("dry run: model disimpan ke", os.environ["ML_DRY_RUN"])
        return 0
    r = http(site + "/api/ml/models", data=model, token=token)
    log("kirim model:", json.dumps(r))
    return 0 if r.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
