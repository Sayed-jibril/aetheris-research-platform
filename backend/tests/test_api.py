from fastapi.testclient import TestClient
from app.main import app


def test_health_and_projects_crud():
    with TestClient(app) as client:
        res = client.get("/api/v1/health")
        assert res.status_code == 200
        assert res.json()["status"] == "ok"

        # List projects (seeds default project if empty)
        projects = client.get("/api/v1/projects").json()
        assert len(projects) >= 1
        proj_id = projects[0]["id"]

        # Sample dataset + AutoDiscovery
        ds_res = client.post(f"/api/v1/datasets/sample/{proj_id}")
        assert ds_res.status_code == 200
        ds_id = ds_res.json()["id"]

        ad_res = client.post(f"/api/v1/datasets/{ds_id}/autodiscovery", json={"context": "Solar test"})
        assert ad_res.status_code == 200
        assert ad_res.json()["total_tests_run"] > 0
        assert len(ad_res.json()["experiments"]) > 0

        # NL correlation analysis (verifies abs + exec namespace)
        nl_res = client.post(
            f"/api/v1/datasets/{ds_id}/analyze",
            json={"prompt": "Which variables have the strongest relationship with power_output_kw?"},
        )
        assert nl_res.status_code == 200
        nl_data = nl_res.json()
        assert nl_data["error"] is None
        assert nl_data["result"]["strongest_predictor"] == "solar_irradiance_wm2"


def test_federated_multi_database_search():
    with TestClient(app) as client:
        # Verify each scholarly database connector individually
        for provider in ["openalex", "arxiv", "pubmed", "crossref"]:
            res = client.post(
                "/api/v1/search/papers",
                json={"query": "solar energy forecasting", "sources": [provider], "limit": 5},
            )
            assert res.status_code == 200
            assert len(res.json()) >= 1, f"{provider} returned 0 results"

        # Semantic Scholar (may occasionally rate-limit unauthenticated burst, so check 200 OK)
        s2_res = client.post(
            "/api/v1/search/papers",
            json={"query": "attention is all you need", "sources": ["semanticscholar"], "limit": 5},
        )
        assert s2_res.status_code == 200

        # Combined federated search across all 5 with sort_by=recent
        fed_res = client.post(
            "/api/v1/search/papers",
            json={
                "query": "solar energy forecasting",
                "sources": ["openalex", "semanticscholar", "arxiv", "pubmed", "crossref"],
                "sort_by": "recent",
                "limit": 25,
            },
        )
        assert fed_res.status_code == 200
        assert len(fed_res.json()) >= 5

        # Ask single paper endpoint
        ask_res = client.post(
            "/api/v1/search/papers/ask",
            json={
                "question": "What is the main contribution?",
                "title": "Sample Study",
                "abstract": "This study introduces a lightweight solar forecasting transformer achieving 12% lower RMSE.",
            },
        )
        assert ask_res.status_code == 200
        assert "answer" in ask_res.json()
