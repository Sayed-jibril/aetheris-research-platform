import asyncio
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.data_service import run_nl_analysis


def test_paperfinder_precision_no_astrophysics_noise():
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/search/papers",
            json={"query": "solar microgrid forecasting Africa", "limit": 15},
        )
        assert res.status_code == 200
        papers = res.json()
        assert len(papers) >= 3
        bad_terms = ("solar flare", "solar cycle", "meridional flow", "dynamo", "heliosphere", "coronal")
        for p in papers:
            text = f"{p['title']} {p.get('abstract', '')}".lower()
            assert not any(b in text for b in bad_terms), f"Off-topic astrophysics paper leaked: {p['title']}"


def test_ask_paper_abstains_without_evidence():
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/search/papers/ask",
            json={
                "question": "What was the sample size and p-value?",
                "title": "Untitled Stub Paper",
                "abstract": "",
                "tldr": "",
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["source_used"] == "Metadata only"
        assert "cannot answer" in body["answer"].lower()


def test_data_analysis_statistical_exactness():
    df = pd.DataFrame({
        "site_region": ["East_Africa", "East_Africa", "East_Africa", "West_Africa", "West_Africa", "West_Africa"],
        "solar_irradiance_wm2": [400.0, 600.0, 800.0, 450.0, 650.0, 850.0],
        "ambient_temp_c": [25.0, 28.0, 30.0, 27.0, 29.0, 32.0],
        "power_output_kw": [6.0, 9.0, 12.0, 6.5, 9.5, 12.5],
    })
    reg = asyncio.run(run_nl_analysis(df, "Run linear regression of power_output_kw on solar_irradiance_wm2 and ambient_temp_c"))
    assert reg["result"]["target"] == "power_output_kw"
    assert reg["result"]["r_squared"] > 0.99

    med = asyncio.run(run_nl_analysis(df, "What is the median power_output_kw by site_region?"))
    assert "median" in med["explanation"].lower()
    assert "kruskal-wallis" in med["explanation"].lower()
    assert med["result"]["group_medians"]["East_Africa"] == 9.0
