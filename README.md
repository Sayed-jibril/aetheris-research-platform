# Evidelo — Evidence-Grounded AI Research Intelligence Platform

**Live Platform:** [https://evidelo.onrender.com/](https://evidelo.onrender.com/)  
**API Health Endpoint:** [https://evidelo-api.onrender.com/api/v1/health](https://evidelo-api.onrender.com/api/v1/health)

![Evidelo Platform Preview](docs/evidelo-preview.png)

Evidelo is a 100% free, open-source AI scientific research and discovery platform built for university students, postgraduate researchers, lecturers, and independent scientists. Rather than relying on unverified pretrained model memory, Evidelo retrieves real academic publications across **9 scholarly databases**, enforces strict citation verification gates, analyzes uploaded PDFs and datasets, and persists all user workspaces privately in browser **IndexedDB**.

---

## Core Capabilities

### 1. Discover (`PaperFinder` & Citation Mapping)
- **9 Free Scholarly Databases Queried in Parallel:**
  - **OpenAlex** · **Semantic Scholar** · **arXiv** · **PubMed** · **Crossref** · **Europe PMC** · **DOAJ** · **OpenAIRE Graph** · **HAL Open Archive**
- Natural-language query decomposition, relevance scoring, and match explanations.
- Filters for publication year, minimum citations, Open Access full text, Global South focus, database selection, and custom paper count (`1–200`).
- Interactive forward/backward citation explorer (`Cited By` / `References`), **Ask Paper** Q&A, BibTeX/RIS/APA/IEEE/Harvard citation copy, and **Citation Similarity Maps**.

### 2. Synthesize (`ScholarQA`, `Systematic Reviews` & `Theorizer`)
- **Literature Reviews** in three depths: **Quick**, **Balanced**, and **Deep (50+ papers)** with inline `[1]`, `[2]` citations locked to verified sources.
- **Systematic Review Screening:** PRISMA-style `Include` / `Maybe` / `Exclude` screening with transparent audit trail and structured comparison matrices.
- **Theorizer:** Synthesizes cross-study evidence and contradictions into testable hypotheses, variables, experimental methodologies, and validation strategies.

### 3. Analyze (`PDF Intelligence` & `ResearchDataLab` + `AutoDiscovery`)
- **PDF Intelligence:** Dual-pane PDF reader + semantic Q&A with page-level evidence excerpts and multi-document comparison tables.
- **ResearchDataLab:** Upload CSV, XLSX, JSON, or Parquet datasets; run automated profiling, missing/duplicate checks, and natural-language statistical analysis (`pandas`, `numpy`, `scipy`) with reproducible Python code and charts.
- **AutoDiscovery:** Automatically surfaces statistical patterns, correlations, anomalies, and ranked candidate hypotheses from uploaded datasets.

### 4. Library & Write
- Organize saved papers into project workspaces, export references (**BibTeX**, **RIS**), draft manuscripts with verified citations, and export/import portable JSON workspace backups.

---

## Zero-Cost Architecture (`$0/month`)

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend** | Next.js 16 (Static Export), TypeScript, Tailwind CSS | Always-on static site hosted on **Render Static Site** |
| **Client Storage** | Browser **IndexedDB** (`aetheris_research_db`) | Private local persistence for projects, papers, reviews, PDFs (`Blob`), and datasets |
| **Backend** | Python 3.11, FastAPI, `pypdf`, `pandas`, `numpy`, `scipy` | Stateless AI & scientific compute hosted on **Render Web Service** |
| **AI Inference** | NVIDIA NIM (primary), OpenRouter, Mistral AI, or local Ollama | Query decomposition, synthesis, cloud embeddings (`nv-embedqa-mistral-7b-v2`), Theorizer |

---

## Local Development

### Prerequisites
- **Node.js 20+**
- **Python 3.11+**

### 1. Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env`:
```env
AETHERIS_NVIDIA_API_KEY=your_nvidia_nim_key
AETHERIS_NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
# Optional fallbacks / dedicated Semantic Scholar quota:
# AETHERIS_OPENROUTER_API_KEY=your_openrouter_key
# AETHERIS_MISTRAL_API_KEY=your_mistral_key
# AETHERIS_SEMANTIC_SCHOLAR_API_KEY=your_s2_key
```

Start the API server:
```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`.

---

## Deploying to Render (1-Click Blueprint)

This repository includes [`render.yaml`](render.yaml) for zero-cost deployment on Render:
1. Fork or push this repository to GitHub.
2. In your Render Dashboard, select **New + → Blueprint** and connect the repository.
3. Set `AETHERIS_NVIDIA_API_KEY` (and optionally `AETHERIS_SEMANTIC_SCHOLAR_API_KEY`) when prompted.
4. *(Optional)* Point a free UptimeRobot monitor at `https://<your-backend>.onrender.com/api/v1/health` every 10 minutes to keep the backend warm.

---

## License

Open-source under the MIT License.
