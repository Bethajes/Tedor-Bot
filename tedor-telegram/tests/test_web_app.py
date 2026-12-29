"""The website's public, account and admin routes, over HTTP."""

from __future__ import annotations

from typing import Any

import pytest

from app.api.miniapp.auth import create_web_token
from app.config import settings
from app.enums import TutorStatus
from app.models import JobPost, SupportTicket, WebLoginCode
from app.services import job_application_service as applications
from app.services import job_post_service, rate_limit, web_login_service
from app.services.tutor_profile_service import create_ethiopian_tutor, record_document
from app.services.tutor_service import get_tutor_by_telegram_id

ADMIN = 111
SUBJECT = {"grades": ["High school (9-10)"], "subjects": ["Mathematics"]}


@pytest.fixture(autouse=True)
def _limits():
    rate_limit.reset()
    yield
    rate_limit.reset()


def auth(user_id: int, name: str = "Abebe") -> dict[str, str]:
    return {"X-Telegram-Token": create_web_token(user_id, name=name)}


def tutor(db: Any, user_id: int, *, verified: bool = True, **extra: Any) -> Any:
    row = create_ethiopian_tutor(
        db,
        {
            "telegram_user_id": user_id,
            "full_name": f"Tutor {user_id}",
            "phone": "+251911234567",
            "locations": ["Bole"],
            **SUBJECT,
            **extra,
        },
    )
    if verified:
        row.status = str(TutorStatus.VERIFIED)
    db.commit()
    return row


def complete_tutor(db: Any, user_id: int, **extra: Any) -> Any:
    row = tutor(
        db, user_id, gender="Male", age=25, current_address="Bole", english_proficiency=8,
        education_level="UNIVERSITY_STUDENT", university="AASTU", department="EE",
        university_year=2024, entrance_exam_max_score=700, entrance_exam_score=600,
        entrance_exam_year=2020, academic_stream="NATURAL", cgpa=3.5,
        teaching_experience_years=2, teaching_experience_description="Tutored maths",
        **extra,
    )  # fmt: skip
    for kind in ("UNIVERSITY_TRANSCRIPT", "UNIVERSITY_ENTRANCE_RESULT", "CURRENT_UNIVERSITY_DOCUMENT"):
        record_document(db, row, document_type=kind, file_id="f" * 30, message_id=5)
    db.commit()
    db.refresh(row)
    return row


def job(db: Any, *, published: bool = True, **extra: Any) -> JobPost:
    post = job_post_service.create_job_post(
        db,
        {
            "telegram_user_id": ADMIN, "location": "Bole", "student_level": "9th Grader",
            "tutor_category": "Both Male and Female", "duration": "1 hour/day",
            "frequency": "3 days/week", "subjects": "Mathematics", "compensation": "5000 ETB",
            **extra,
        },
    )  # fmt: skip
    if published:
        job_post_service.mark_published(db, post, -1, 9)
    db.commit()
    return post


# -- signing in --------------------------------------------------------------


def test_continue_with_telegram(client: Any, db: Any, monkeypatch: Any) -> None:
    monkeypatch.setattr(settings, "bot_username", "TedorTestBot", raising=False)
    started = client.post("/api/miniapp/auth/telegram/start").json()
    assert started["url"].startswith("https://t.me/TedorTestBot?start=login_")
    link = started["url"].split("login_")[1]
    poll = {"poll_token": started["poll_token"]}

    assert client.post("/api/miniapp/auth/telegram/poll", json=poll).json() == {"status": "pending"}
    # Holding the link is not enough to collect the session.
    assert (
        client.post("/api/miniapp/auth/telegram/poll", json={"poll_token": link}).json()["status"]
        == "expired"
    )
    assert web_login_service.approve_link(db, link, 9001, "Sara")
    db.commit()
    done = client.post("/api/miniapp/auth/telegram/poll", json=poll).json()
    assert done["status"] == "approved"
    me = client.get(
        "/api/miniapp/me", headers={"X-Telegram-Token": done["access_token"]}
    ).json()
    assert me["name"] == "Sara" and me["tutor"] is None and not me["is_admin"]
    # Once only.
    assert client.post("/api/miniapp/auth/telegram/poll", json=poll).json()["status"] == "expired"


def test_the_code_is_really_sent(client: Any, db: Any, fake_telegram_bot: Any) -> None:
    tutor(db, 9002)
    response = client.post("/api/miniapp/auth/code", json={"phone": "0911234567"})
    assert response.status_code == 202 and response.json()["delivered"]
    assert response.json()["dev_code"] is None
    message = fake_telegram_bot.sent_messages[-1]
    assert message["chat_id"] == 9002
    code = message["text"].split("<b>")[1].split("</b>")[0]
    verified = client.post(
        "/api/miniapp/auth/verify", json={"phone": "0911234567", "code": code}
    )
    assert verified.status_code == 200


def test_guessing_a_code_runs_out(client: Any, db: Any, fake_telegram_bot: Any) -> None:
    tutor(db, 9003)
    client.post("/api/miniapp/auth/code", json={"phone": "0911234567"})
    for _ in range(settings.mini_app_code_max_attempts):
        assert (
            client.post(
                "/api/miniapp/auth/verify", json={"phone": "0911234567", "code": "nope"}
            ).status_code
            == 401
        )
    db.expire_all()
    assert db.query(WebLoginCode).count() == 0


def test_a_made_up_forwarded_address_does_not_reset_the_limit(client: Any) -> None:
    codes = [
        client.post(
            "/api/miniapp/auth/code",
            json={"phone": "0999"},
            headers={"X-Forwarded-For": f"1.2.3.{n}, 10.0.0.1"},
        ).status_code
        for n in range(settings.mini_app_code_rate_limit + 1)
    ]
    assert codes[-1] == 429


def test_the_published_placeholder_secret_is_refused(monkeypatch: Any) -> None:
    import jwt

    from app.api.miniapp.auth import user_from_web_token

    placeholder = "change-me-to-a-long-random-string-at-least-32-chars"
    monkeypatch.setattr(settings, "mini_app_jwt_secret", placeholder, raising=False)
    forged = jwt.encode({"telegram_user_id": ADMIN, "exp": 9999999999}, placeholder, "HS256")
    assert user_from_web_token(forged) is None


# -- public ------------------------------------------------------------------


def test_public_pages_show_no_private_data(client: Any, db: Any) -> None:
    shown = tutor(db, 9010)
    tutor(db, 9011, verified=False)
    listed = client.get("/api/public/tutors").json()
    assert [item["id"] for item in listed["items"]] == [shown.public_tutor_id]
    detail = client.get(f"/api/public/tutors/{shown.public_tutor_id}")
    assert "251911234567" not in detail.text and "9010" not in detail.json().values()


@pytest.mark.parametrize(
    ("query", "count"),
    [
        ("subject=Mathematics", 1), ("subject=Physics", 0), ("grade=9th Grader", 1),
        ("grade=2nd Grader", 0), ("area=bole", 1), ("area=CMC", 0), ("mode=IN_PERSON", 1),
        ("mode=ONLINE", 0), ("q=tutor math", 1), ("q=zzz", 0),
    ],
)  # fmt: skip
def test_tutor_filters(client: Any, db: Any, query: str, count: int) -> None:
    tutor(db, 9012)
    assert client.get(f"/api/public/tutors?{query}").json()["total"] == count


def test_only_published_jobs_are_public(client: Any, db: Any) -> None:
    live, draft = job(db), job(db, published=False)
    assert [i["id"] for i in client.get("/api/public/jobs").json()["items"]] == [live.public_post_id]
    assert client.get(f"/api/public/jobs/{draft.public_post_id}").status_code == 404


# -- a tutor -----------------------------------------------------------------


def test_a_tutor_can_edit_their_profile(client: Any, db: Any) -> None:
    tutor(db, 9020)
    response = client.patch(
        "/api/miniapp/tutor/profile",
        headers=auth(9020),
        json={"university": "AASTU", "subjects": ["Physics"], "locations": [{"name": "CMC"}],
              "entrance_exam_score": 612, "entrance_exam_max_score": 700, "phone": ""},
    )  # fmt: skip
    assert response.status_code == 200, response.text
    db.expire_all()
    row = get_tutor_by_telegram_id(db, 9020)
    assert (row.university, row.subject_list, row.location_list) == ("AASTU", ["Physics"], ["CMC"])
    assert row.entrance_exam_score == 612 and row.phone == "+251911234567"
    bad = client.patch("/api/miniapp/tutor/profile", headers=auth(9020), json={"age": 4})
    assert bad.status_code == 422


def test_apply_withdraw_and_apply_again(client: Any, db: Any) -> None:
    complete_tutor(db, 9021)
    ref = job(db).public_post_id
    url = f"/api/miniapp/jobs/{ref}"
    for _ in range(2):
        details = client.get(url, headers=auth(9021)).json()
        assert "score" in details, details
        done = client.post(f"{url}/confirm", headers=auth(9021)).json()
        assert done["status"] == "SUBMITTED" and done["confirmed"]
        gone = client.post(f"/api/miniapp/me/applications/{ref}/withdraw", headers=auth(9021))
        assert gone.json()["status"] == "WITHDRAWN"


def test_confirm_needs_a_complete_profile_and_the_right_category(client: Any, db: Any) -> None:
    unfinished = tutor(db, 9022)
    post = job(db)
    applications.start_or_get_application(db, unfinished, post)
    db.commit()
    url = f"/api/miniapp/jobs/{post.public_post_id}/confirm"
    assert client.post(url, headers=auth(9022)).status_code == 409

    complete_tutor(db, 9023)
    women = job(db, tutor_category="Female")
    seen = client.get(f"/api/miniapp/jobs/{women.public_post_id}", headers=auth(9023)).json()
    assert seen["profile_state"] == "BLOCKED"


# -- a parent ----------------------------------------------------------------

REQUEST = {
    "parent_name": "Almaz <b>", "student_name": "Sara", "country": "Ethiopia",
    "education_level": ["9th Grader"], "subject": "Mathematics", "mode": "IN_PERSON",
    "location": "Bole", "contact": "+251911000000", "schedule": "Weekdays",
}  # fmt: skip


def test_a_request_reaches_the_channel_and_ranks_the_nearby_tutor_first(
    client: Any, db: Any, fake_telegram_bot: Any
) -> None:
    far = tutor(db, 9030, locations=["CMC"])
    near = tutor(db, 9031)
    result = client.post("/api/miniapp/parent/submit", headers=auth(9040), json=REQUEST).json()
    assert [m["public_tutor_id"] for m in result["matches"]] == [
        near.public_tutor_id, far.public_tutor_id,
    ]  # fmt: skip
    assert "level" in result["matches"][0]["reasons"], "grades must count, not only levels"
    chats = {message["chat_id"] for message in fake_telegram_bot.sent_messages}
    assert settings.student_request_chat_id in chats
    assert all("Almaz <b>" not in m["text"] for m in fake_telegram_bot.sent_messages)

    rid = result["public_request_id"]
    matches = client.get(f"/api/miniapp/me/requests/{rid}/matches", headers=auth(9040)).json()
    assert matches["matches"][0]["id"] == near.public_tutor_id
    assert client.get(f"/api/miniapp/me/requests/{rid}/matches", headers=auth(9041)).status_code == 404
    assert client.post(f"/api/miniapp/me/requests/{rid}/close", headers=auth(9041)).status_code == 404
    assert client.post(f"/api/miniapp/me/requests/{rid}/close", headers=auth(9040)).json()["status"] == "CLOSED"
    pick = {"request_id": rid, "tutor_id": near.public_tutor_id}
    assert client.post("/api/miniapp/parent/select-tutor", headers=auth(9040), json=pick).status_code == 409


@pytest.mark.parametrize("change", [{"mode": "MOON"}, {"contact": ""}, {"budget": "lots"}, {"budget": "nan"}])
def test_a_bad_request_is_refused(client: Any, change: dict[str, Any]) -> None:
    response = client.post("/api/miniapp/parent/submit", headers=auth(9042), json={**REQUEST, **change})
    assert response.status_code == 422


def test_an_unverified_tutor_cannot_be_picked(client: Any, db: Any) -> None:
    hidden = tutor(db, 9032, verified=False)
    rid = client.post("/api/miniapp/parent/submit", headers=auth(9043), json=REQUEST).json()["public_request_id"]
    pick = {"request_id": rid, "tutor_id": hidden.public_tutor_id}
    assert client.post("/api/miniapp/parent/select-tutor", headers=auth(9043), json=pick).status_code == 404


# -- admin -------------------------------------------------------------------


def test_every_admin_route_is_closed_to_everyone_else(client: Any) -> None:
    from app.api.routes.admin import router

    checked = 0
    for route in router.routes:
        path = route.path
        for name in ("tdr_id", "file_id", "request_id", "reference", "application_id", "ticket_id"):
            path = path.replace("{" + name + "}", "1")
        for method in route.methods:
            assert client.request(method, path, json={}).status_code == 401, path
            assert client.request(method, path, json={}, headers=auth(5)).status_code == 403, path
            checked += 1
    assert checked >= 18


def test_verifying_a_tutor_tells_them(client: Any, db: Any, fake_telegram_bot: Any) -> None:
    row = tutor(db, 9050, verified=False)
    url = f"/api/admin/tutors/{row.public_tutor_id}"
    assert client.get("/api/admin/tutors?status=WAITING", headers=auth(ADMIN)).json()["total"] == 1
    assert client.get(url, headers=auth(ADMIN)).json()["details"]["phone"] == "+251911234567"
    done = client.post(f"{url}/status", headers=auth(ADMIN), json={"status": "VERIFIED"})
    assert done.json()["status"] == "VERIFIED"
    assert any(m["chat_id"] == 9050 and "verified" in m["text"] for m in fake_telegram_bot.sent_messages)
    assert client.get("/api/public/tutors").json()["total"] == 1
    assert client.post(f"{url}/status", headers=auth(ADMIN), json={"status": "KING"}).status_code == 422


def test_create_publish_and_close_a_job(client: Any, db: Any, fake_telegram_bot: Any, monkeypatch: Any) -> None:
    from telegram.error import TelegramError

    monkeypatch.setattr(settings, "bot_username", "TedorTestBot", raising=False)
    monkeypatch.setattr(settings, "job_post_chat_id", -555, raising=False)
    body = {"location": "Bole", "student_level": ["9th Grader"], "tutor_category": "Female",
            "duration": "1 hour/day", "frequency": "Daily", "subjects": ["Mathematics"],
            "compensation": "5000 ETB"}  # fmt: skip
    assert client.post("/api/admin/jobs", headers=auth(ADMIN), json={}).status_code == 422
    draft = client.post("/api/admin/jobs", headers=auth(ADMIN), json=body).json()
    assert draft["status"] == "DRAFT"
    url = f"/api/admin/jobs/{draft['id']}"

    fake_telegram_bot.fail_next = TelegramError("no rights")
    assert client.post(f"{url}/publish", headers=auth(ADMIN)).status_code == 502
    assert client.get("/api/public/jobs").json()["total"] == 0
    assert client.post(f"{url}/publish", headers=auth(ADMIN)).json()["status"] == "PUBLISHED"
    assert client.get("/api/public/jobs").json()["total"] == 1
    assert client.post(f"{url}/close", headers=auth(ADMIN)).json()["status"] == "CLOSED"
    assert client.get("/api/public/jobs").json()["total"] == 0


def test_support_round_trip(client: Any, db: Any, fake_telegram_bot: Any) -> None:
    body = {"category": "PAYMENT", "message": "I paid twice"}
    ticket = client.post("/api/miniapp/me/support", headers=auth(9060), json=body).json()["id"]
    assert client.post("/api/miniapp/me/support", headers=auth(9060), json={}).status_code == 422
    reply = client.post(
        f"/api/admin/tickets/{ticket}/reply", headers=auth(ADMIN), json={"message": "Refunded"}
    )
    assert reply.json()["status"] == "ANSWERED"
    assert fake_telegram_bot.sent_messages[-1]["chat_id"] == 9060
    db.expire_all()
    assert db.query(SupportTicket).one().admin_message_id


def test_admin_moves_an_application(client: Any, db: Any) -> None:
    row, post = complete_tutor(db, 9070), job(db)
    application, _ = applications.start_or_get_application(db, row, post)
    applications.submit(db, application)
    db.commit()
    item = client.get("/api/admin/applications", headers=auth(ADMIN)).json()["items"][0]
    url = f"/api/admin/applications/{item['id']}/status"
    assert client.post(url, headers=auth(ADMIN), json={"status": "SHORTLISTED"}).json()["status"] == "SHORTLISTED"
    assert client.post(url, headers=auth(ADMIN), json={"status": "STARTED"}).status_code == 422


def test_expired_init_data_is_refused() -> None:
    import hashlib
    import hmac
    import time
    from urllib.parse import urlencode

    from app.api.miniapp.auth import AuthError, validate_init_data

    def signed(age: int) -> str:
        params = {"auth_date": str(int(time.time()) - age), "user": '{"id":1}'}
        text = "\n".join(f"{k}={v}" for k, v in sorted(params.items()))
        key = hmac.new(b"WebAppData", b"t", hashlib.sha256).digest()
        return urlencode({**params, "hash": hmac.new(key, text.encode(), hashlib.sha256).hexdigest()})

    assert validate_init_data(signed(60), "t")["id"] == 1
    with pytest.raises(AuthError):
        validate_init_data(signed(3 * 86400), "t")




def test_an_applicant_cannot_verify_themselves(client: Any, db: Any) -> None:
    body = {"full_name": "Sly", "phone": "+251911234567", "locations": ["Bole"], **SUBJECT,
            "status": "VERIFIED"}  # fmt: skip
    done = client.post("/api/miniapp/tutor/submit", headers=auth(9080), json=body)
    assert done.status_code == 201 and done.json()["status"] == "PENDING"


def test_an_online_tutor_needs_no_area(client: Any) -> None:
    body = {"full_name": "Hana", "phone": "+251911234567", "locations": [], **SUBJECT,
            "teaching_mode": "ONLINE"}  # fmt: skip
    assert client.post("/api/miniapp/tutor/submit", headers=auth(9081), json=body).status_code == 201


def test_areas_are_suggested_as_you_type(client: Any) -> None:
    from app.database import get_session_factory
    from app.services import location_registry_service

    session = get_session_factory()()
    location_registry_service.seed_registry(session)
    session.commit()
    session.close()
    names = [a["name"] for a in client.get("/api/public/areas?q=bol").json()["areas"]]
    assert "Bole" in names


def test_the_form_asks_for_the_documents_the_server_requires() -> None:
    """``requiredDocuments`` in the web form is a copy of the server's rule."""
    import re
    from pathlib import Path
    from types import SimpleNamespace

    from app.enums import EducationLevel
    from app.services.profile_completion_service import required_documents_for

    source = (Path(__file__).parents[1] / "mini-app/src/forms/tutor/sections.ts").read_text()
    copy = {
        level: set(re.findall(r'"(\w+)"', kinds))
        for level, kinds in re.findall(r"^    ([A-Z_]+): \[(.*?)\],$", source, re.M)
    }
    always = {"UNIVERSITY_TRANSCRIPT", "UNIVERSITY_ENTRANCE_RESULT"}
    for level in EducationLevel:
        needed = set(required_documents_for(SimpleNamespace(education_level=str(level))))
        assert copy[str(level)] | always == needed, level


def test_the_bot_approves_a_sign_in(db: Any) -> None:
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, patch

    from app.bot.handlers import web_login

    link = web_login_service.create_link(db)
    secret = link.start_param.removeprefix("login_")
    db.commit()
    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=77, full_name="Sara"),
        callback_query=SimpleNamespace(data=f"weblogin:ok:{secret}"),
    )
    assert len(update.callback_query.data.encode()) <= 64, "Telegram's limit"
    assert len(link.start_param) <= 64, "Telegram's limit"
    with patch.multiple(web_login, safe_reply=AsyncMock(), safe_edit=AsyncMock(), answer=AsyncMock()):
        asyncio.run(web_login.login_start(update, SimpleNamespace(args=[link.start_param])))
        assert link.match_code in web_login.safe_reply.call_args.args[1]
        assert web_login_service.collect_link(db, link.poll_token)[0] == "pending"
        asyncio.run(web_login.login_callback(update, SimpleNamespace()))
    db.expire_all()
    assert web_login_service.collect_link(db, link.poll_token) == ("approved", 77, "Sara")


# -- inside Telegram ---------------------------------------------------------


def test_a_shared_number_reaches_the_form_but_a_forwarded_one_does_not(client: Any, db: Any) -> None:
    import asyncio
    from types import SimpleNamespace

    from app.bot.handlers.start import save_shared_contact

    def share(owner: int) -> None:
        contact = SimpleNamespace(user_id=owner, phone_number="251911000111")
        update = SimpleNamespace(
            effective_user=SimpleNamespace(id=9100),
            effective_message=SimpleNamespace(contact=contact),
        )
        asyncio.run(save_shared_contact(update, None))

    url = "/api/miniapp/me/phone"
    share(owner=1)
    assert client.get(url, headers=auth(9100)).json() == {"phone": None}
    share(owner=9100)
    share(owner=9100)  # again: replaced, not an error
    assert client.get(url, headers=auth(9100)).json() == {"phone": "+251911000111"}
    assert client.get(url, headers=auth(9101)).json() == {"phone": None}


def test_the_menu_button_needs_https(monkeypatch: Any) -> None:
    from app.bot.mini_app import menu_button

    for url, works in (("", False), ("http://x.et", False), ("https://x.et", True)):
        monkeypatch.setattr(settings, "mini_app_url", url, raising=False)
        assert (menu_button() is not None) is works


def test_job_posts_link_into_the_app_only_when_asked(monkeypatch: Any) -> None:
    from app.bot.keyboards.job_apply import job_apply_keyboard

    monkeypatch.setattr(settings, "mini_app_url", "https://x.et", raising=False)
    assert len(job_apply_keyboard("JOB-000001", "Bot").inline_keyboard) == 1
    monkeypatch.setattr(settings, "mini_app_direct_links", True, raising=False)
    rows = job_apply_keyboard("JOB-000001", "Bot").inline_keyboard
    assert rows[1][0].url == "https://t.me/Bot?startapp=job_JOB-000001"


def test_a_document_can_be_sent_to_the_admin(client: Any, db: Any, fake_telegram_bot: Any) -> None:
    row = complete_tutor(db, 9110)
    url = f"/api/admin/tutors/{row.public_tutor_id}/files/{row.documents[0].id}/send"
    assert client.post(url, headers=auth(ADMIN)).json() == {"sent": True}
    assert fake_telegram_bot.sent_documents[-1]["chat_id"] == ADMIN
