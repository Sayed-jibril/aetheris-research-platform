import json
import re
from typing import Any
import httpx

from ..config import settings


async def check_ollama_status() -> dict[str, Any]:
    cloud_providers = []
    if settings.nvidia_api_key:
        cloud_providers.append(f"nvidia:{settings.nvidia_model}")
    if settings.mistral_api_key or settings.mistral_api_key_backup:
        cloud_providers.append(f"mistral:{settings.mistral_model}")
    if settings.openrouter_api_key:
        cloud_providers.append(f"openrouter:{settings.openrouter_model}")

    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(f"{settings.ollama_base_url}/api/tags")
            if resp.status_code == 200:
                data = resp.json()
                models = [m.get("name", "") for m in data.get("models", [])]
                return {
                    "available": True,
                    "base_url": settings.ollama_base_url,
                    "models": cloud_providers + models,
                    "active_llm": cloud_providers[0] if cloud_providers else (settings.default_llm_model if settings.default_llm_model in models else (models[0] if models else None)),
                    "active_embed": settings.default_embed_model if settings.default_embed_model in models else None,
                }
    except Exception as exc:
        if cloud_providers:
            return {"available": True, "models": cloud_providers, "active_llm": cloud_providers[0]}
        return {"available": False, "error": str(exc), "models": [], "active_llm": None}
    return {"available": bool(cloud_providers), "models": cloud_providers, "active_llm": cloud_providers[0] if cloud_providers else None}


async def _call_openai_compat(
    url: str,
    api_key: str,
    model: str,
    system: str,
    prompt: str,
    temperature: float,
    timeout: float,
    extra_headers: dict[str, str] | None = None,
) -> str | None:
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    payload: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
        "temperature": temperature,
        "max_tokens": 1800,
    }
    if "integrate.api.nvidia.com" in url:
        payload["chat_template_kwargs"] = {"enable_thinking": False}
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                content = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
                content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
                if content:
                    return content
    except Exception:
        return None
    return None


async def generate_text(
    prompt: str,
    system: str = "You are an objective, evidence-grounded scientific research assistant. Never fabricate citations, DOIs, or statistics.",
    model: str | None = None,
    temperature: float = 0.2,
    timeout: float = 60.0,
) -> str | None:
    # 1. Fast NVIDIA NIM primary + fallback model (~1.8-2.7s), then local Ollama offline fallback
    cloud_timeout = min(timeout, 15.0)
    if settings.nvidia_api_key:
        for nv_model in (settings.nvidia_model, "qwen/qwen4-35b-a3b"):
            out = await _call_openai_compat(
                "https://integrate.api.nvidia.com/v1/chat/completions",
                settings.nvidia_api_key,
                nv_model,
                system,
                prompt,
                temperature,
                cloud_timeout,
            )
            if out:
                return out

    # 2. Local Ollama fallback
    target_model = model or settings.default_llm_model
    payload = {
        "model": target_model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
        "stream": False,
        "keep_alive": "15m",
        "options": {"temperature": temperature, "num_predict": 1400},
    }
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(f"{settings.ollama_base_url}/api/chat", json=payload)
            if resp.status_code == 200:
                content = resp.json().get("message", {}).get("content", "")
                # Strip <think>...</think> tags if qwen3 emits reasoning tags
                content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
                return content
    except Exception:
        return None
    return None


async def generate_json(
    prompt: str,
    system: str = "Return strictly valid JSON only, with no markdown fences or commentary.",
    model: str | None = None,
    timeout: float = 60.0,
) -> dict[str, Any] | list[Any] | None:
    raw = await generate_text(prompt=prompt, system=system, model=model, temperature=0.1, timeout=timeout)
    if not raw:
        return None
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        return json.loads(cleaned)
    except Exception:
        # Try extracting first JSON object or array
        match = re.search(r"(\{.*\}|\[.*\])", cleaned, flags=re.DOTALL)
        if match:
            try:
                return json.loads(match.group(1))
            except Exception:
                return None
    return None


async def embed_texts(texts: list[str], input_type: str = "passage") -> list[list[float]]:
    if not texts:
        return []
    if settings.nvidia_api_key:
        try:
            async with httpx.AsyncClient(timeout=25.0) as client:
                resp = await client.post(
                    "https://integrate.api.nvidia.com/v1/embeddings",
                    headers={
                        "Authorization": f"Bearer {settings.nvidia_api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": settings.nvidia_embed_model,
                        "input": [t[:1800] for t in texts],
                        "input_type": input_type,
                        "encoding_format": "float",
                        "truncate": "END",
                    },
                )
                if resp.status_code == 200:
                    data = resp.json().get("data", [])
                    out: list[list[float]] = [[] for _ in texts]
                    for item in data:
                        if isinstance(item, dict) and isinstance(item.get("index"), int):
                            idx = item["index"]
                            if 0 <= idx < len(out):
                                out[idx] = item.get("embedding", [])
                    if any(out):
                        return out
        except Exception:
            pass
    return [[] for _ in texts]


async def embed_text(text: str, model: str | None = None) -> list[float]:
    if settings.nvidia_api_key:
        batch = await embed_texts([text], input_type="query")
        if batch and batch[0]:
            return batch[0]

    target_model = model or settings.default_embed_model
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{settings.ollama_base_url}/api/embeddings",
                json={"model": target_model, "prompt": text[:4000]},
            )
            if resp.status_code == 200:
                return resp.json().get("embedding", [])
    except Exception:
        pass
    return []
