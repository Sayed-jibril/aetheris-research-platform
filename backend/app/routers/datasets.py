import json
from uuid import uuid4
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import settings
from ..database import get_db
from ..models import DataAnalysis, Dataset
from ..schemas import AutoDiscoveryRequest, DatasetAnalyzeRequest
from ..services.data_service import load_dataframe, profile_dataframe, run_autodiscovery, run_nl_analysis

router = APIRouter(prefix="/datasets", tags=["datasets"])


@router.post("/upload")
async def upload_dataset(
    project_id: str = Form(...),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")
    suffix = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if suffix not in ("csv", "xlsx", "xls", "json", "parquet"):
        raise HTTPException(status_code=400, detail="Supported formats: CSV, XLSX, JSON, Parquet.")

    ds_id = str(uuid4())
    dest = settings.upload_dir / f"{ds_id}_{file.filename}"
    dest.write_bytes(await file.read())

    try:
        df = load_dataframe(dest)
        profile = profile_dataframe(df)
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Failed to parse dataset: {exc}")

    ds = Dataset(
        id=ds_id,
        project_id=project_id,
        name=file.filename,
        file_path=str(dest),
        file_format=suffix,
        row_count=profile["row_count"],
        column_count=profile["column_count"],
        profile_json=json.dumps(profile),
    )
    db.add(ds)
    await db.commit()
    return {
        "id": ds.id,
        "project_id": ds.project_id,
        "name": ds.name,
        "file_format": ds.file_format,
        "row_count": ds.row_count,
        "column_count": ds.column_count,
        "profile": profile,
    }


@router.post("/sample/{project_id}")
async def create_sample_dataset(project_id: str, db: AsyncSession = Depends(get_db)):
    """Create (or return existing) realistic scientific solar microgrid dataset CSV."""
    existing_stmt = select(Dataset).where(Dataset.project_id == project_id, Dataset.name == "solar_microgrid_africa.csv")
    existing = (await db.execute(existing_stmt)).scalars().first()
    if existing:
        return {
            "id": existing.id,
            "project_id": existing.project_id,
            "name": existing.name,
            "file_format": existing.file_format,
            "row_count": existing.row_count,
            "column_count": existing.column_count,
            "profile": json.loads(existing.profile_json or "{}"),
        }

    import numpy as np
    import pandas as pd

    rng = np.random.default_rng(42)
    n = 120
    irradiance = rng.normal(620, 140, n).clip(120, 1050)
    temp_c = rng.normal(28, 4.5, n).clip(15, 42)
    humidity = rng.normal(58, 15, n).clip(20, 95)
    region = rng.choice(["East_Africa", "West_Africa", "North_Africa"], size=n)
    efficiency = np.where(region == "North_Africa", 0.21, np.where(region == "East_Africa", 0.19, 0.17))
    power_kw = (irradiance * efficiency * 0.08 - 0.12 * (temp_c - 25) + rng.normal(0, 0.45, n)).clip(1.0, 25.0)

    df = pd.DataFrame({
        "site_region": region,
        "solar_irradiance_wm2": np.round(irradiance, 2),
        "ambient_temp_c": np.round(temp_c, 2),
        "relative_humidity_pct": np.round(humidity, 2),
        "panel_efficiency": np.round(efficiency, 3),
        "power_output_kw": np.round(power_kw, 3),
    })

    ds_id = str(uuid4())
    dest = settings.upload_dir / f"{ds_id}_solar_microgrid_africa.csv"
    df.to_csv(dest, index=False)
    profile = profile_dataframe(df)

    ds = Dataset(
        id=ds_id,
        project_id=project_id,
        name="solar_microgrid_africa.csv",
        file_path=str(dest),
        file_format="csv",
        row_count=profile["row_count"],
        column_count=profile["column_count"],
        profile_json=json.dumps(profile),
    )
    db.add(ds)
    await db.commit()
    return {
        "id": ds.id,
        "project_id": ds.project_id,
        "name": ds.name,
        "file_format": ds.file_format,
        "row_count": ds.row_count,
        "column_count": ds.column_count,
        "profile": profile,
    }


@router.get("/{project_id}")
async def list_datasets(project_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(Dataset).where(Dataset.project_id == project_id).order_by(Dataset.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": d.id,
            "project_id": d.project_id,
            "name": d.name,
            "file_format": d.file_format,
            "row_count": d.row_count,
            "column_count": d.column_count,
            "profile": json.loads(d.profile_json or "{}"),
            "created_at": d.created_at,
        }
        for d in rows
    ]


@router.post("/{dataset_id}/analyze")
async def analyze_dataset(dataset_id: str, payload: DatasetAnalyzeRequest, db: AsyncSession = Depends(get_db)):
    ds = await db.get(Dataset, dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    df = load_dataframe(ds.file_path if isinstance(ds.file_path, type(settings.upload_dir)) else __import__("pathlib").Path(ds.file_path))
    out = await run_nl_analysis(df, payload.prompt)

    rec = DataAnalysis(
        dataset_id=ds.id,
        prompt=payload.prompt,
        analysis_type="nl_query",
        generated_code=out.get("code", ""),
        results_json=json.dumps(out),
    )
    db.add(rec)
    await db.commit()
    return {"id": rec.id, **out}


@router.post("/{dataset_id}/autodiscovery")
async def autodiscover_dataset(dataset_id: str, payload: AutoDiscoveryRequest, db: AsyncSession = Depends(get_db)):
    ds = await db.get(Dataset, dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    from pathlib import Path

    df = load_dataframe(Path(ds.file_path))
    out = run_autodiscovery(df, context=payload.context, target_column=payload.target_column, max_hypotheses=payload.max_hypotheses)
    rec = DataAnalysis(
        dataset_id=ds.id,
        prompt=payload.context or "Autonomous Statistical Discovery",
        analysis_type="auto_discovery",
        generated_code="run_autodiscovery(df)",
        results_json=json.dumps(out),
    )
    db.add(rec)
    await db.commit()
    return {"id": rec.id, **out}


@router.get("/{dataset_id}/history")
async def dataset_history(dataset_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(DataAnalysis).where(DataAnalysis.dataset_id == dataset_id).order_by(DataAnalysis.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "prompt": r.prompt,
            "analysis_type": r.analysis_type,
            "results": json.loads(r.results_json or "{}"),
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.delete("/{dataset_id}")
async def delete_dataset(dataset_id: str, db: AsyncSession = Depends(get_db)):
    ds = await db.get(Dataset, dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    await db.delete(ds)
    await db.commit()
    return {"deleted": True, "id": dataset_id}
