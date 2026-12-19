"""PDV Lanchonete — API FastAPI."""
from __future__ import annotations

from time import perf_counter

_module_start = perf_counter()

from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from threading import BoundedSemaphore

import logging
import os

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings

_sentry_start = perf_counter()
if settings.sentry_dsn:  # pragma: no cover - ativo apenas em produção com DSN
    try:
        import sentry_sdk

        sentry_sdk.init(dsn=settings.sentry_dsn, traces_sample_rate=0.0, send_default_pii=False)
    except ImportError:  # sdk não instalado (dev minimalista)
        pass

_sentry_end = perf_counter()
from app.routers import (
    auth,
    bi,
    caixa,
    categorias,
    configuracoes,
    cozinha,
    delivery,
    despesas,
    estoque,
    fornecedores,
    mesas,
    pagamentos,
    pedidos,
    produtos,
    producao,
    reposicao,
    publico,
    relatorios,
    restaurantes,
    sistema,
    usuarios,
)


_imports_done = perf_counter()
_log = logging.getLogger("uvicorn.error")


def _process_age_ms() -> float | None:
    # Linux/Render: inclui o interpretador e o Uvicorn antes de importar app.main.
    try:
        from time import CLOCK_BOOTTIME, clock_gettime
        with open("/proc/self/stat", encoding="utf8") as stat:
            started = int(stat.read().rsplit(")", 1)[1].split()[19])
        return round(1000 * (clock_gettime(CLOCK_BOOTTIME) - started / os.sysconf("SC_CLK_TCK")))
    except (ImportError, OSError, ValueError, IndexError):
        return None


@asynccontextmanager
async def lifespan(_: FastAPI):
    from app.core.firebase import get_firebase_app

    before_admin = perf_counter()
    get_firebase_app()
    now = perf_counter()
    _log.info(
        "startup process_age_ms=%s imports_ms=%.1f sentry_ms=%.1f routes_ms=%.1f firebase_admin_ms=%.1f",
        _process_age_ms(), (_imports_done - _module_start - (_sentry_end - _sentry_start)) * 1000,
        (_sentry_end - _sentry_start) * 1000, (before_admin - _imports_done) * 1000,
        (now - before_admin) * 1000,
    )
    yield


app = FastAPI(
    title="PDV Lanchonete API",
    version="2.0.0",
    description="Backend FastAPI + Firebase para o PDV de lanchonete",
    lifespan=lifespan,
)

class _Erros500Json(BaseHTTPMiddleware):
    """Exceção não tratada vira 500 JSON.

    Registrado ANTES do CORSMiddleware (fica por dentro), a resposta passa
    pela pilha CORS e volta COM Access-Control-Allow-Origin — sem isso o
    browser mascara o 500 como "erro de CORS" e ninguém descobre a causa.
    """

    async def dispatch(self, request: Request, call_next):
        try:
            return await call_next(request)
        except Exception as exc:  # pragma: no cover - caminho de falha
            logging.getLogger("uvicorn.error").exception(
                f"500 em {request.method} {request.url.path}: {type(exc).__name__}: {exc}"
            )
            return JSONResponse(
                status_code=500,
                content={"detail": f"Erro interno: {type(exc).__name__}"},
            )


# ordem importa: _Erros500Json primeiro (interno), CORS por último (externo)
app.add_middleware(_Erros500Json)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for router in (
    auth.router,
    restaurantes.router,
    categorias.router,
    produtos.router,
    producao.router,
    mesas.router,
    pedidos.router,
    pagamentos.router,
    cozinha.router,
    estoque.router,
    reposicao.router,
    fornecedores.router,
    despesas.router,
    caixa.router,
    delivery.router,
    publico.router,
    relatorios.router,
    configuracoes.router,
    usuarios.router,
    sistema.router,
):
    app.include_router(router, prefix="/api")
app.include_router(bi.router, prefix='/api')


@app.api_route("/health", methods=["GET", "HEAD"], tags=["meta"])
def health(request: Request, response: Response) -> dict:
    """LIVENESS — nunca toca o Firestore (não derruba o serviço em queda
    temporária da dependência). Verificação de dependência: use /ready."""
    response.headers["Cache-Control"] = "no-store"
    # GET simples, sem cookies. Não ampliar a lista CORS das rotas privadas.
    origin = request.headers.get("origin")
    if origin == "https://nexocomanda.web.app" and origin not in settings.cors_origin_list:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers.add_vary_header("Origin")
    return {"status": "ok", "project": settings.project_id, "commit": os.environ.get("RENDER_GIT_COMMIT")}


# Uma única operação por processo, sem fila. O prazo externo inclui criação
# do cliente/credenciais, que pode bloquear antes do timeout do RPC.
_ping_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ready")
_ping_slot = BoundedSemaphore(1)
_READY_TIMEOUT = 1.5


def _ping() -> None:
    from app.core.firebase import get_db

    get_db().collection("_healthcheck").document("ping").get(
        timeout=_READY_TIMEOUT, retry=None,
    )


@app.api_route("/ready", methods=["GET", "HEAD"], tags=["meta"])
def ready() -> JSONResponse:
    unavailable = JSONResponse(status_code=503, content={"status": "unavailable"})
    if not _ping_slot.acquire(blocking=False):
        return unavailable
    try:
        future = _ping_pool.submit(_ping)
    except RuntimeError:
        _ping_slot.release()
        return unavailable
    # Se a dependência ignorar o prazo, manter o slot ocupado até o término.
    future.add_done_callback(lambda _: _ping_slot.release())
    try:
        future.result(timeout=_READY_TIMEOUT)
    except Exception:
        _log.warning("ready: Firestore indisponível")
        return unavailable
    return JSONResponse(status_code=200, content={"status": "ready"})
