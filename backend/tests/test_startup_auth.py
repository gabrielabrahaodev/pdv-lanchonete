from unittest.mock import MagicMock

from fastapi.testclient import TestClient
from firebase_admin import auth as fb_auth

from app.main import app
from app.services import auth_service, base
from tests.conftest import seed


def test_me_perfil_por_requisicao(db, monkeypatch):
    monkeypatch.setattr(auth_service, "get_db", lambda: db)
    token = MagicMock(return_value={"uid": "u", "restaurantId": "a", "papel": "admin"})
    monkeypatch.setattr("app.core.security.fb_auth.verify_id_token", token)
    seed(db, "a", "usuarios", "u", {"ativo": True, "papel": "caixa", "tema": "escuro"})
    seed(db, "b", "usuarios", "u", {"ativo": True, "papel": "admin"})
    read = MagicMock(wraps=base.get_item)
    monkeypatch.setattr(base, "get_item", read)
    client = TestClient(app)
    def me():
        return client.get("/api/auth/me", headers={"Authorization": "Bearer token"})
    result = me().json()
    assert result["restaurantId"] == "a" and result["papel"] == "caixa"
    assert result["perfil"]["tema"] == "escuro"
    read.assert_called_once_with("a", "usuarios", "u")
    token.assert_called_once_with("token", check_revoked=True)
    seed(db, "a", "usuarios", "u", {"ativo": False, "papel": "caixa"})
    assert me().status_code == 403
    token.side_effect = fb_auth.RevokedIdTokenError("revoked")
    assert me().status_code == 401
    token.side_effect = TimeoutError()
    assert me().status_code == 503
    assert read.call_count == 2
