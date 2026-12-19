"""Liveness (/health) x readiness (/ready) — P1-M.

/health: NUNCA toca o Firestore (liveness — não derruba o serviço em queda
temporária). /ready: leitura curta com timeout baixo; falha → 503 genérico
(sem expor detalhes de credenciais/projeto).
"""
import pytest
from fastapi.testclient import TestClient

from tests.conftest import RID


@pytest.fixture
def client():
    from app.main import app

    # Sem `with` — não roda a lifespan (em testes, Firebase real é proibido).
    return TestClient(app)


def _patch_firestore(monkeypatch, behavior):
    import app.core.firebase as fb

    if behavior == "ok":
        class _Ping:
            def get(self, *, timeout, retry):
                assert timeout == 1.5 and retry is None
                class _S:
                    exists = False

                return _S()

        class _Doc:
            def document(self, _path):
                return _Ping()

        class _Db:
            def collection(self, _c):
                return _Doc()

        monkeypatch.setattr(fb, "get_db", lambda: _Db())
    else:
        def _raise():
            raise TimeoutError("ping estourou")

        monkeypatch.setattr(fb, "get_db", _raise)


def test_health_liveness_nao_toca_firestore(client, monkeypatch):
    """/health sobe mesmo com Firestore quebrado (não chama get_db)."""
    import app.core.firebase as fb

    calls = []

    def _count():
        calls.append(1)
        raise AssertionError("health não deve acessar Firestore")

    monkeypatch.setattr(fb, "get_db", _count)
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert not calls


def test_ready_ok_quando_firestore_saudavel(client, monkeypatch):
    _patch_firestore(monkeypatch, "ok")
    r = client.get("/ready")
    assert r.status_code == 200
    assert r.json() == {"status": "ready"}


def test_ready_503_genérico_quando_firestore_cai(client, monkeypatch):
    _patch_firestore(monkeypatch, "erro")
    r = client.get("/ready")
    assert r.status_code == 503
    assert r.json() == {"status": "unavailable"}
    # sem detalhes internos (credenciais/projeto)
    body = r.text
    assert "project" not in body.lower()
    assert "credential" not in body.lower()
    assert "timeouterror" not in body.lower()


def test_ready_head_sem_corpo(client, monkeypatch):
    _patch_firestore(monkeypatch, "ok")
    r = client.head("/ready")
    assert r.status_code == 200


def test_health_informa_commit_sem_consultar_firestore(client, monkeypatch):
    monkeypatch.setenv('RENDER_GIT_COMMIT', 'a'*40)
    assert client.get('/health').json()['commit'] == 'a'*40
    monkeypatch.delenv('RENDER_GIT_COMMIT')
    assert client.get('/health').json()['commit'] is None


def test_health_cors_isolado(client):
    from app.core.config import settings

    origin = "https://nexocomanda.web.app"
    response = client.get("/health", headers={"Origin": origin})
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["access-control-allow-origin"] == origin
    if origin not in settings.cors_origin_list:
        assert "access-control-allow-origin" not in client.get("/api/auth/me", headers={"Origin": origin}).headers
    assert "access-control-allow-origin" not in client.get("/health", headers={"Origin": origin + ".invalid"}).headers


def test_ready_lento_sem_fila(client, monkeypatch):
    from threading import Event
    from time import monotonic
    import app.main as main

    release, started = Event(), Event()
    calls = []

    def lento():
        calls.append(1)
        started.set()
        release.wait(4)

    monkeypatch.setattr(main, "_ping", lento)
    try:
        start = monotonic()
        assert client.get("/ready").status_code == 503
        assert started.is_set() and 1.4 <= monotonic() - start < 2.5
        for _ in range(4):
            assert client.get("/ready").status_code == 503
        assert calls == [1]
        assert client.get("/health").status_code == 200
    finally:
        release.set()
        main._ping_pool.submit(lambda: None).result(timeout=2)
    monkeypatch.setattr(main, "_ping", lambda: None)
    assert client.get("/ready").status_code == 200
