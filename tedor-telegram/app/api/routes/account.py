"""The signed-in person's own page: requests, applications, messages."""

from __future__ import annotations

import json
import logging
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.client_ip import client_ip
from app.api.miniapp.auth import TelegramUser, get_current_telegram_user
from app.config import settings
from app.database import get_db
from app.enums import RequestStatus
from app.models import SharedContact, StudentRequest, SupportTicket, utcnow
from app.services import job_application_service as applications
from app.services import (
    draft_service,
    profile_completion_service,
    rate_limit,
    search_service,
    student_service,
    support_service,
)
from app.services.tutor_service import get_tutor_by_tdr_id, get_tutor_by_telegram_id

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/miniapp/me", tags=["account"])
DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[TelegramUser, Depends(get_current_telegram_user)]


def is_admin(user: TelegramUser) -> bool:
    return int(user.id) in {int(item) for item in settings.admin_user_ids}


def _iso(value: Any) -> str | None:
    return value.isoformat() if value else None


def _draft_step(session: Session, user_id: int, kind: str) -> int | None:
    draft = draft_service.get_draft(session, user_id, kind)
    if draft is None:
        return None
    payload = json.loads(draft.payload)
    answered = [k for k, v in payload.items() if k != "_step" and v not in (None, "", [])]
    return int(payload.get("_step") or 0) if answered else None


@router.get("")
def overview(session: DbSession, user: CurrentUser) -> dict[str, Any]:
    tutor = get_tutor_by_telegram_id(session, user.id)
    profile = None
    tutor_applications: list[dict[str, Any]] = []
    if tutor is not None:
        assessment = profile_completion_service.assess(tutor)
        profile = {
            "id": tutor.public_tutor_id,
            "name": tutor.display_name,
            "status": tutor.status,
            "state": str(assessment.state),
            "percentage": assessment.percentage,
            "missing": list(assessment.outstanding),
            "reason": assessment.reason,
        }
        for row in applications.applications_for_tutor(session, tutor):
            tutor_applications.append(
                {
                    "job": row.job_id,
                    "subjects": row.job_post.subjects,
                    "level": row.job_post.student_level,
                    "location": row.job_post.location,
                    "status": row.status,
                    "status_label": applications.status_label(row.status),
                    "open": row.job_post.is_published,
                    "updated_at": _iso(row.updated_at),
                }
            )

    requests = []
    for row in session.execute(
        select(StudentRequest)
        .where(StudentRequest.telegram_user_id == user.id)
        .order_by(StudentRequest.id.desc())
        .limit(20)
    ).scalars():
        chosen = get_tutor_by_tdr_id(session, row.matched_tutor_id) if row.matched_tutor_id else None
        requests.append(
            {
                "id": row.public_request_id,
                "subject": row.subject,
                "level": row.education_level,
                "student": row.student_name,
                "mode": row.mode,
                "location": row.location,
                "status": row.status,
                "tutor": chosen.display_name if chosen else None,
                "created_at": _iso(row.created_at),
            }
        )

    tickets = [
        {
            "id": row.public_ticket_id,
            "category": row.category,
            "message": row.message,
            "status": row.status,
            "created_at": _iso(row.created_at),
        }
        for row in session.execute(
            select(SupportTicket)
            .where(SupportTicket.telegram_user_id == user.id)
            .order_by(SupportTicket.id.desc())
            .limit(10)
        ).scalars()
    ]
    return {
        "name": user.first_name or (tutor.display_name if tutor else ""),
        "is_admin": is_admin(user),
        "tutor": profile,
        "applications": tutor_applications,
        "requests": requests,
        "tickets": tickets,
        "drafts": {
            "tutor": None if tutor is not None else _draft_step(session, user.id, "tutor"),
            "parent": _draft_step(session, user.id, "parent"),
        },
    }


@router.get("/phone")
def shared_phone(session: DbSession, user: CurrentUser) -> dict[str, Any]:
    """The number this person shared with the bot, if it has arrived."""
    row = session.get(SharedContact, user.id)
    return {"phone": row.phone if row is not None else None}


def _own_request(session: Session, user: TelegramUser, request_id: str) -> StudentRequest:
    row = student_service.get_request_by_id(session, request_id.strip().upper())
    # Same answer for "not yours" and "not there", so ids cannot be probed.
    if row is None or row.telegram_user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    return row


@router.get("/requests/{request_id}/matches")
def request_matches(request_id: str, session: DbSession, user: CurrentUser) -> dict[str, Any]:
    """Tutors who fit an earlier request, scored against who is verified now."""
    from app.api.routes.public import tutor_card

    row = _own_request(session, user, request_id)
    return {
        "id": row.public_request_id,
        "status": row.status,
        "selected": row.matched_tutor_id,
        "matches": [
            {
                **tutor_card(item.tutor),
                "percentage": round(100 * item.score / search_service.MAX_SCORE),
                "reasons": list(item.reasons),
            }
            for item in search_service.match_tutors(session, row, limit=5)
        ],
    }


@router.post("/requests/{request_id}/close")
def close_request(request_id: str, session: DbSession, user: CurrentUser) -> dict[str, Any]:
    row = _own_request(session, user, request_id)
    row.status = str(RequestStatus.CLOSED)
    row.updated_at = utcnow()
    session.commit()
    return {"id": row.public_request_id, "status": row.status}


@router.post("/applications/{reference}/withdraw")
def withdraw_application(reference: str, session: DbSession, user: CurrentUser) -> dict[str, Any]:
    tutor = get_tutor_by_telegram_id(session, user.id)
    row = applications.get_application(session, reference, tutor) if tutor else None
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")
    if row.status == "REJECTED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="This application is already decided."
        )
    applications.withdraw(session, row)
    session.commit()
    return {"job": row.job_id, "status": row.status}


@router.post("/support", status_code=status.HTTP_201_CREATED)
async def send_support_message(
    body: dict[str, Any], request: Request, session: DbSession, user: CurrentUser
) -> dict[str, Any]:
    if not rate_limit.allow("support", f"{user.id}:{client_ip(request)}", limit=5, window=3600).allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="You have sent several messages already. We will reply in Telegram.",
        )
    try:
        ticket = support_service.create_ticket(
            session,
            telegram_user_id=user.id,
            name=f"{user.first_name} {user.last_name}".strip(),
            username=user.username,
            category=str(body.get("category") or ""),
            message=str(body.get("message") or ""),
        )
    except support_service.SupportError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    session.commit()
    ticket_id = ticket.public_ticket_id

    try:
        from app.services import notification_service  # lazy to avoid circular import
        from app.services.storage_service import TelegramStorageService
        from app.services.telegram_client import get_bot

        bot = get_bot()
        if bot is not None:
            # Records the message id that lets an admin answer by replying to it.
            await TelegramStorageService(bot).store_support_ticket(ticket_id)
        await notification_service.notify_support_ticket(bot, ticket)
    except Exception:
        logger.exception("Support ticket %s was saved but not forwarded", ticket_id)
    return {"id": ticket_id, "status": "OPEN"}


__all__ = ["is_admin", "router"]
