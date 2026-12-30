import io
import contextlib
import math
import re
from pathlib import Path
from typing import Any
import numpy as np
import pandas as pd
from scipy import stats

from .ollama_client import generate_json


def load_dataframe(file_path: Path) -> pd.DataFrame:
    suffix = file_path.suffix.lower()
    if suffix == ".csv":
        return pd.read_csv(file_path)
    if suffix in (".xlsx", ".xls"):
        return pd.read_excel(file_path)
    if suffix == ".json":
        return pd.read_json(file_path)
    if suffix == ".parquet":
        return pd.read_parquet(file_path)
    raise ValueError(f"Unsupported dataset format: {suffix}")


def load_dataframe_from_bytes(raw: bytes, filename: str) -> pd.DataFrame:
    suffix = f".{filename.rsplit('.', 1)[-1].lower()}" if "." in filename else ""
    buf = io.BytesIO(raw)
    if suffix == ".csv":
        return pd.read_csv(buf)
    if suffix in (".xlsx", ".xls"):
        return pd.read_excel(buf)
    if suffix == ".json":
        return pd.read_json(buf)
    if suffix == ".parquet":
        return pd.read_parquet(buf)
    raise ValueError(f"Unsupported dataset format: {suffix}")


def profile_dataframe(df: pd.DataFrame) -> dict[str, Any]:
    numeric_cols = df.select_dtypes(include=[np.number]).columns.tolist()
    cat_cols = df.select_dtypes(exclude=[np.number]).columns.tolist()
    columns_info = []

    for col in df.columns:
        s = df[col]
        missing = int(s.isna().sum())
        info: dict[str, Any] = {
            "name": str(col),
            "dtype": str(s.dtype),
            "missing": missing,
            "missing_pct": round((missing / max(len(df), 1)) * 100, 1),
            "unique": int(s.nunique(dropna=True)),
        }
        if col in numeric_cols and s.dropna().shape[0] > 0:
            info["mean"] = round(float(s.mean()), 4)
            info["std"] = round(float(s.std()), 4) if s.dropna().shape[0] > 1 else 0.0
            info["min"] = round(float(s.min()), 4)
            info["max"] = round(float(s.max()), 4)
        columns_info.append(info)

    preview = df.head(25).replace({np.nan: None}).to_dict(orient="records")
    return {
        "row_count": int(len(df)),
        "column_count": int(len(df.columns)),
        "duplicate_rows": int(df.duplicated().sum()),
        "numeric_columns": [str(c) for c in numeric_cols],
        "categorical_columns": [str(c) for c in cat_cols],
        "columns": columns_info,
        "preview": preview,
    }


def _safe_exec_analysis(df: pd.DataFrame, code: str) -> dict[str, Any]:
    """Execute restricted analytical Python against a copy of df."""
    banned = ["import os", "import sys", "subprocess", "open(", "eval(", "exec(", "__import__", "socket", "shutil", "pathlib"]
    for token in banned:
        if token in code:
            return {"error": f"Blocked unsafe operation in generated code: {token}", "stdout": "", "result": None}

    local_env: dict[str, Any] = {
        "df": df.copy(),
        "pd": pd,
        "np": np,
        "stats": stats,
        "result": {},
        "chart": None,
    }
    buf = io.StringIO()
    try:
        safe_builtins = {
            "len": len,
            "range": range,
            "round": round,
            "min": min,
            "max": max,
            "sum": sum,
            "abs": abs,
            "pow": pow,
            "any": any,
            "all": all,
            "sorted": sorted,
            "list": list,
            "dict": dict,
            "set": set,
            "tuple": tuple,
            "str": str,
            "float": float,
            "int": int,
            "bool": bool,
            "print": print,
            "zip": zip,
            "enumerate": enumerate,
        }
        local_env["__builtins__"] = safe_builtins
        with contextlib.redirect_stdout(buf):
            exec(compile(code, "<sandbox>", "exec"), local_env)
        return {"error": None, "stdout": buf.getvalue(), "result": local_env.get("result"), "chart": local_env.get("chart")}
    except Exception as exc:
        return {"error": str(exc), "stdout": buf.getvalue(), "result": None, "chart": None}


async def run_nl_analysis(df: pd.DataFrame, prompt: str) -> dict[str, Any]:
    prompt_l = prompt.lower()
    num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
    cat_cols = df.select_dtypes(exclude=[np.number]).columns.tolist()

    mentioned_num = [c for c in num_cols if c.lower() in prompt_l]
    mentioned_cat = [c for c in cat_cols if c.lower() in prompt_l]

    # 1. Filtered aggregation (e.g., "What is the median ambient_temp_c in North_Africa?")
    if mentioned_num and any(k in prompt_l for k in ("median", "mean", "average", "min", "max", "sum")) and any(k in prompt_l for k in (" in ", " for ", " where ", " when ")):
        target_num = mentioned_num[0]
        agg_fn = "median" if "median" in prompt_l else ("min" if "min" in prompt_l else ("max" if "max" in prompt_l else "mean"))
        matched_val = None
        matched_col = None
        for c in cat_cols:
            for val in df[c].dropna().astype(str).unique():
                if val.lower() in prompt_l:
                    matched_val = val
                    matched_col = c
                    break
            if matched_val:
                break
        if matched_col and matched_val:
            code = (
                f"sub = df[df['{matched_col}'].astype(str) == {matched_val!r}]['{target_num}'].dropna()\n"
                f"val = round(float(sub.{agg_fn}()), 4) if len(sub) else None\n"
                f"all_means = df.groupby('{matched_col}')['{target_num}'].{agg_fn}().round(3).to_dict()\n"
                f"result = {{'filter': f'{matched_col} == {matched_val}', 'metric': '{agg_fn}({target_num})', 'value': val, 'n': int(len(sub))}}\n"
                f"chart = {{'type': 'bar', 'title': '{agg_fn.title()} {target_num} by {matched_col}', 'x': [str(k) for k in all_means.keys()], 'y': [float(v) for v in all_means.values()], 'x_label': '{matched_col}', 'y_label': '{agg_fn.title()} {target_num}'}}"
            )
            exec_out = _safe_exec_analysis(df, code)
            res = exec_out.get("result") or {}
            explanation = f"For {matched_col} = {matched_val} (n = {res.get('n', 0)}), the {agg_fn} of {target_num} is {res.get('value')}."
            return {"prompt": prompt, "code": code, "explanation": explanation, "stdout": exec_out.get("stdout", ""), "result": res, "chart": exec_out.get("chart"), "error": exec_out.get("error")}

    # 2. Linear regression (handles "of <Y> on <X1, X2>" and "predicting <Y> from <X1, X2>")
    if len(num_cols) >= 2 and any(k in prompt_l for k in ("regress", "predict")):
        target = None
        m_of_on = re.search(r"of\s+([a-z0-9_]+)\s+on\s+", prompt_l)
        m_pred = re.search(r"predict(?:ing)?\s+([a-z0-9_]+)", prompt_l)
        for m in (m_of_on, m_pred):
            if m:
                cand = m.group(1)
                matched = [c for c in num_cols if c.lower() == cand]
                if matched:
                    target = matched[0]
                    break
        if not target:
            target = mentioned_num[0] if mentioned_num else num_cols[-1]
        predictors = [c for c in (mentioned_num if len(mentioned_num) > 1 else num_cols) if c != target][:4]
        code = (
            f"cols = {predictors!r} + ['{target}']\n"
            f"clean = df[cols].dropna()\n"
            f"X = np.column_stack([np.ones(len(clean))] + [clean[c].values for c in {predictors!r}])\n"
            f"y = clean['{target}'].values\n"
            f"beta, _, _, _ = np.linalg.lstsq(X, y, rcond=None)\n"
            f"y_hat = X @ beta\n"
            f"ss_res = float(np.sum((y - y_hat) ** 2))\n"
            f"ss_tot = float(np.sum((y - np.mean(y)) ** 2)) or 1.0\n"
            f"r2 = round(1.0 - ss_res / ss_tot, 4)\n"
            f"coefs = {{c: round(float(b), 4) for c, b in zip(['intercept'] + {predictors!r}, beta)}}\n"
            f"result = {{'target': '{target}', 'r_squared': r2, 'coefficients': coefs, 'n': int(len(clean))}}\n"
            f"chart = {{'type': 'scatter', 'title': f'Actual vs Predicted {target} (R² = {{r2}})', 'x': [round(float(v), 3) for v in y_hat[:500]], 'y': [round(float(v), 3) for v in y[:500]], 'x_label': 'Predicted {target}', 'y_label': 'Actual {target}'}}"
        )
        exec_out = _safe_exec_analysis(df, code)
        res = exec_out.get("result") or {}
        explanation = f"Fitted a linear regression predicting {target} from {', '.join(predictors)} (R² = {res.get('r_squared')}, n = {res.get('n')})."
        return {"prompt": prompt, "code": code, "explanation": explanation, "stdout": exec_out.get("stdout", ""), "result": res, "chart": exec_out.get("chart"), "error": exec_out.get("error")}

    # 3. Fast, exact grouped comparison (supports both mean/ANOVA and median/Kruskal-Wallis)
    if mentioned_cat and (mentioned_num or num_cols) and any(k in prompt_l for k in ("compare", "average", "mean", "median", "across", "by ", "group", "region")):
        cat_col = mentioned_cat[0]
        target_num = mentioned_num[0] if mentioned_num else num_cols[-1]
        use_median = "median" in prompt_l
        stat_fn = "median" if use_median else "mean"
        test_name = "Kruskal-Wallis" if use_median else "one-way ANOVA"
        test_call = "stats.kruskal(*groups)" if use_median else "stats.f_oneway(*groups)"
        code = (
            f"grouped = df.groupby('{cat_col}')['{target_num}'].agg(['count', '{stat_fn}', 'std']).dropna()\n"
            f"groups = [g['{target_num}'].dropna().values for _, g in df.groupby('{cat_col}') if len(g['{target_num}'].dropna()) >= 2]\n"
            f"stat_val, p_val = {test_call} if len(groups) >= 2 else (0.0, 1.0)\n"
            f"vals = {{str(k): round(float(v), 3) for k, v in grouped['{stat_fn}'].items()}}\n"
            f"result = {{'group_by': '{cat_col}', 'metric': '{stat_fn}({target_num})', 'group_{stat_fn}s': vals, 'p_value': round(float(p_val), 6)}}\n"
            f"chart = {{'type': 'bar', 'title': '{stat_fn.title()} {target_num} by {cat_col}', 'x': list(vals.keys()), 'y': list(vals.values()), 'x_label': '{cat_col}', 'y_label': '{stat_fn.title()} {target_num}'}}"
        )
        exec_out = _safe_exec_analysis(df, code)
        res = exec_out.get("result") or {}
        vals_str = ", ".join(f"{k}: {v}" for k, v in (res.get(f"group_{stat_fn}s") or {}).items())
        p_val = res.get("p_value", 1.0)
        sig = "statistically significant" if p_val < 0.05 else "not statistically significant"
        explanation = f"Compared {stat_fn} {target_num} across {cat_col} ({vals_str}). The difference across groups is {sig} ({test_name} p = {p_val})."
        return {"prompt": prompt, "code": code, "explanation": explanation, "stdout": exec_out.get("stdout", ""), "result": res, "chart": exec_out.get("chart"), "error": exec_out.get("error")}

    # 4. Full pairwise correlation scan & matrix (handles "most important patterns" or "correlation matrix")
    if len(num_cols) >= 2 and any(k in prompt_l for k in ("correlat", "relationship", "strongest", "affect", "predict", "influence", "pattern", "matrix")):
        target = mentioned_num[0] if mentioned_num else num_cols[-1]
        other_nums = [c for c in num_cols if c != target]
        code = (
            f"corrs = {{}}\n"
            f"for col in {other_nums!r}:\n"
            f"    clean = df[[col, '{target}']].dropna()\n"
            f"    if len(clean) >= 3:\n"
            f"        r, p = stats.pearsonr(clean[col], clean['{target}'])\n"
            f"        if not np.isnan(r): corrs[col] = round(float(r), 4)\n"
            f"best_col = max((abs(v), k) for k, v in corrs.items())[1] if corrs else '{other_nums[0]}'\n"
            f"clean_best = df[[best_col, '{target}']].dropna()\n"
            f"result = {{'target': '{target}', 'correlations': corrs, 'strongest_predictor': best_col}}\n"
            f"chart = {{'type': 'scatter', 'title': f'{{best_col}} vs {target} (r = {{corrs.get(best_col, 0)}})', 'x': clean_best[best_col].head(500).tolist(), 'y': clean_best['{target}'].head(500).tolist(), 'x_label': best_col, 'y_label': '{target}'}}"
        )
        exec_out = _safe_exec_analysis(df, code)
        res = exec_out.get("result") or {}
        best = res.get("strongest_predictor", "")
        r_best = (res.get("correlations") or {}).get(best, 0)
        explanation = f"Ranked all numeric variables against {target}. The strongest linear relationship is with {best} (r = {r_best})."
        return {"prompt": prompt, "code": code, "explanation": explanation, "stdout": exec_out.get("stdout", ""), "result": res, "chart": exec_out.get("chart"), "error": exec_out.get("error")}

    # 3. Fast outlier / distribution check
    if num_cols and any(k in prompt_l for k in ("outlier", "distribut", "unusual", "anomal")):
        target = mentioned_num[0] if mentioned_num else num_cols[-1]
        code = (
            f"s = df['{target}'].dropna()\n"
            f"q1, q3 = s.quantile(0.25), s.quantile(0.75)\n"
            f"iqr = q3 - q1\n"
            f"outliers = s[(s < q1 - 1.5 * iqr) | (s > q3 + 1.5 * iqr)]\n"
            f"hist_counts, hist_edges = np.histogram(s, bins=10)\n"
            f"labels = [f'{{round(float(hist_edges[i]), 1)}}–{{round(float(hist_edges[i+1]), 1)}}' for i in range(len(hist_counts))]\n"
            f"result = {{'column': '{target}', 'mean': round(float(s.mean()), 3), 'median': round(float(s.median()), 3), 'outlier_count': int(len(outliers))}}\n"
            f"chart = {{'type': 'bar', 'title': 'Distribution of {target}', 'x': labels, 'y': hist_counts.tolist(), 'x_label': '{target} Range', 'y_label': 'Count'}}"
        )
        exec_out = _safe_exec_analysis(df, code)
        res = exec_out.get("result") or {}
        explanation = f"Checked the distribution of {target}: mean = {res.get('mean')}, median = {res.get('median')}, with {res.get('outlier_count', 0)} statistical outliers (1.5×IQR rule)."
        return {"prompt": prompt, "code": code, "explanation": explanation, "stdout": exec_out.get("stdout", ""), "result": res, "chart": exec_out.get("chart"), "error": exec_out.get("error")}

    cols_summary = ", ".join(f"{c} ({df[c].dtype})" for c in df.columns[:20])
    llm_prompt = (
        f"Dataset columns: {cols_summary}. Shape: {df.shape}.\n"
        f"User question: {prompt}\n\n"
        "Return a JSON object with keys:\n"
        "- 'code': Python snippet using preloaded `df`, `pd`, `np`, `stats`. Store summary dict in `result` and optional chart dict in `chart` with keys {'type': 'bar'|'scatter'|'line', 'title': str, 'x': list, 'y': list, 'x_label': str, 'y_label': str}. Do NOT import anything.\n"
        "- 'explanation': 2-3 sentence scientific explanation of what the analysis tests.\n"
    )
    plan = await generate_json(llm_prompt)
    code = ""
    explanation = ""
    if isinstance(plan, dict) and plan.get("code"):
        code = str(plan["code"])
        explanation = str(plan.get("explanation", ""))
        exec_out = _safe_exec_analysis(df, code)
    else:
        exec_out = {"error": "fallback"}

    # Deterministic fallback statistical analysis if LLM didn't produce runnable code
    if exec_out.get("error"):
        num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
        if len(num_cols) >= 2:
            c1, c2 = num_cols[0], num_cols[1]
            clean = df[[c1, c2]].dropna()
            r, p_val = stats.pearsonr(clean[c1], clean[c2]) if len(clean) >= 3 else (0.0, 1.0)
            code = (
                f"clean = df[['{c1}', '{c2}']].dropna()\n"
                f"r, p_val = stats.pearsonr(clean['{c1}'], clean['{c2}'])\n"
                f"result = {{'variable_x': '{c1}', 'variable_y': '{c2}', 'pearson_r': round(float(r), 4), 'p_value': round(float(p_val), 6), 'n': int(len(clean))}}\n"
                f"chart = {{'type': 'scatter', 'title': '{c1} vs {c2}', 'x': clean['{c1}'].head(80).tolist(), 'y': clean['{c2}'].head(80).tolist(), 'x_label': '{c1}', 'y_label': '{c2}'}}"
            )
            exec_out = _safe_exec_analysis(df, code)
            explanation = f"Computed Pearson correlation between {c1} and {c2} (r = {round(float(r), 3)}, p = {round(float(p_val), 5)})."
        elif len(num_cols) == 1:
            c1 = num_cols[0]
            s = df[c1].dropna()
            code = (
                f"s = df['{c1}'].dropna()\n"
                f"result = {{'column': '{c1}', 'mean': round(float(s.mean()), 4), 'std': round(float(s.std()), 4), 'median': round(float(s.median()), 4), 'n': int(len(s))}}\n"
                f"counts = s.value_counts().head(15)\n"
                f"chart = {{'type': 'bar', 'title': 'Distribution of {c1}', 'x': [str(v) for v in counts.index.tolist()], 'y': counts.values.tolist(), 'x_label': '{c1}', 'y_label': 'Count'}}"
            )
            exec_out = _safe_exec_analysis(df, code)
            explanation = f"Computed descriptive statistics for {c1}."
        else:
            c1 = str(df.columns[0])
            code = (
                f"counts = df['{c1}'].astype(str).value_counts().head(12)\n"
                f"result = {{'column': '{c1}', 'top_categories': counts.to_dict()}}\n"
                f"chart = {{'type': 'bar', 'title': 'Top values in {c1}', 'x': counts.index.tolist(), 'y': counts.values.tolist(), 'x_label': '{c1}', 'y_label': 'Count'}}"
            )
            exec_out = _safe_exec_analysis(df, code)
            explanation = f"Computed frequency distribution for categorical column {c1}."

    return {
        "prompt": prompt,
        "code": code,
        "explanation": explanation,
        "stdout": exec_out.get("stdout", ""),
        "result": exec_out.get("result"),
        "chart": exec_out.get("chart"),
        "error": exec_out.get("error"),
    }


def run_autodiscovery(df: pd.DataFrame, context: str = "", target_column: str | None = None, max_hypotheses: int = 8) -> dict[str, Any]:
    """Run automated statistical hypothesis testing with Benjamini-Hochberg FDR correction and Surprisal scoring."""
    num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
    cat_cols = [c for c in df.select_dtypes(exclude=[np.number]).columns.tolist() if 2 <= df[c].nunique(dropna=True) <= 8]

    candidates: list[dict[str, Any]] = []
    exp_id = 1

    # 1. Pairwise numeric correlations
    for i in range(len(num_cols)):
        for j in range(i + 1, len(num_cols)):
            c1, c2 = num_cols[i], num_cols[j]
            if target_column and target_column not in (c1, c2):
                continue
            clean = df[[c1, c2]].dropna()
            if len(clean) < 5:
                continue
            r, p_val = stats.pearsonr(clean[c1], clean[c2])
            if math.isnan(p_val) or math.isnan(r) or math.isinf(r):
                continue
            candidates.append({
                "id": exp_id,
                "hypothesis": f"Linear association between {c1} and {c2}",
                "test_type": "Pearson Correlation",
                "statistic": round(float(r), 4),
                "p_value": float(p_val),
                "effect_size": round(abs(float(r)), 4),
                "n": int(len(clean)),
                "direction": "Positive" if r > 0 else "Negative",
                "code": f"stats.pearsonr(df['{c1}'].dropna(), df['{c2}'].dropna())",
                "finding": f"r = {round(float(r), 3)}, raw p = {p_val:.2e} across n = {len(clean)} rows.",
            })
            exp_id += 1

    # 2. Group differences (categorical -> numeric)
    for cat in cat_cols[:4]:
        for num in num_cols[:6]:
            if target_column and target_column not in (cat, num):
                continue
            groups = [g[num].dropna().values for _, g in df.groupby(cat) if len(g[num].dropna()) >= 3]
            if len(groups) < 2:
                continue
            f_stat, p_val = stats.f_oneway(*groups)
            if math.isnan(p_val) or math.isnan(f_stat) or math.isinf(f_stat):
                continue
            candidates.append({
                "id": exp_id,
                "hypothesis": f"Difference in mean {num} across {cat} groups",
                "test_type": "One-way ANOVA",
                "statistic": round(float(f_stat), 4),
                "p_value": float(p_val),
                "effect_size": round(min(0.99, float(f_stat) / (float(f_stat) + len(df))), 4),
                "n": int(sum(len(g) for g in groups)),
                "direction": "Group Variance",
                "code": f"stats.f_oneway(*[g['{num}'].dropna() for _, g in df.groupby('{cat}')])",
                "finding": f"F = {round(float(f_stat), 3)}, raw p = {p_val:.2e} across {len(groups)} groups.",
            })
            exp_id += 1

    # Benjamini-Hochberg FDR correction
    m = len(candidates)
    if m > 0:
        indexed = sorted(enumerate(candidates), key=lambda x: x[1]["p_value"])
        prev_q = 1.0
        for rank_rev, (orig_idx, item) in enumerate(reversed(indexed)):
            rank = m - rank_rev
            q = min(prev_q, (item["p_value"] * m) / rank)
            prev_q = q
            candidates[orig_idx]["fdr_q_value"] = round(float(q), 6)
            # Surprisal & Belief Shift (inspired by Ai2 Asta AutoDiscovery)
            belief_before = 0.50
            supported = q < 0.05 and item["effect_size"] >= 0.15
            belief_after = round(min(0.98, 0.55 + item["effect_size"] * 0.45), 3) if supported else round(max(0.08, 0.45 - (1 - item["effect_size"]) * 0.25), 3)
            surprisal = round(abs(belief_after - belief_before) * (1.8 if supported else 0.7), 3)
            candidates[orig_idx]["belief_before"] = belief_before
            candidates[orig_idx]["belief_after"] = belief_after
            candidates[orig_idx]["surprisal"] = surprisal
            candidates[orig_idx]["status"] = "Statistically Supported (Exploratory)" if supported else "Not Supported"

    candidates.sort(key=lambda x: (x.get("surprisal", 0), x.get("effect_size", 0)), reverse=True)
    displayed = candidates[:max_hypotheses]
    return {
        "context": context,
        "total_tests_run": m,
        "significant_fdr_count": sum(1 for c in displayed if c.get("fdr_q_value", 1) < 0.05 and c.get("effect_size", 0) >= 0.15),
        "caveat": "Exploratory statistical associations only. Correlation does not imply causation; experimental validation is required.",
        "experiments": displayed,
    }
