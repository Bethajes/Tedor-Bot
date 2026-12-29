"""The admin side of the website.

Access is the same rule as the bot's: the signed-in Telegram user id must be in
``ADMIN_USER_IDS``. Status changes go through the same services and send the
same messages, so it does not matter which side an admin works from.
"""

from __future__ import annotations

import io
import logging
from types import SimpleNamespace
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session
from telegram.constants import ParseMode
from telegram.error import BadRequest, TelegramError

from app.api.miniapp.auth import TelegramUser, get_current_telegram_user
from app.api.routes.account import _iso, is_admin
from app.api.routes.public import job_card
from app.config import settings
from app.database import get_db
from app.enums import (
    JobApplicationStatus,
    JobPostStatus,
    RequestStatus,
    TicketStatus,
    TutorStatus,
)
from app.models import JobApplication, JobPost, StudentRequest, SupportTicket, Tutor, utcnow
from app.services import job_application_service as applications
from app.services import (
    channel_database,
    job_match_pipeline,
    job_post_service,
    notification_service,
    profile_completion_service,
    storage_service,
    student_service,
    support_service,
    telegram_client,
    tutor_service,
)

logger = logging.getLogger(__name__)


def require_admin(
    user: Annotated[TelegramUser, Depends(get_current_telegram_user)],
) -> TelegramUser:
    if not is_admin(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admins only")
    return user


router = APIRouter(
    prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)]
)
DbSession = Annotated[Session, Depends(get_db)]
Admin = Annotated[TelegramUser, Depends(require_admin)]
PAGE_SIZE = 25


def _not_found(what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found")


def _invalid(message: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=message)


def _choice(value: Any, allowed: Any, what: str) -> str:
    text = str(value or "").strip().upper()
    if text not in {str(item) for item in allowed}:
        raise _invalid(f"Unknown {what}")
    return text


def _page(session: Session, stmt: Any, order: Any, page: int, row: Any) -> dict[str, Any]:
    total = int(session.execute(select(func.count()).select_from(stmt.subquery())).scalar_one())
    rows = session.execute(
        stmt.order_by(order).offset((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)
    ).unique().scalars()
    return {
        "items": [row(item) for item in rows],
        "total": total,
        "page": page,
        "pages": max(1, -(-total // PAGE_SIZE)),
    }


# -- overview ----------------------------------------------------------------


@router.get("/overview")
def overview(session: DbSession) -> dict[str, Any]:
    def count(model: Any, *where: Any) -> int:
        return int(
            session.execute(select(func.count()).select_from(model).where(*where)).scalar_one()
        )

    return {
        "stats": job_match_pipeline.platform_statistics(session),
        "queue": {
            "tutors": count(
                Tutor, Tutor.status.in_(("PENDING", "DOCUMENTS_SUBMITTED", "UNDER_REVIEW"))
            ),
            "requests": count(StudentRequest, StudentRequest.status.in_(("NEW", "MATCHED"))),
            "applications": count(JobApplication, JobApplication.status == "SUBMITTED"),
            "tickets": count(SupportTicket, SupportTicket.status == "OPEN"),
        },
        "database": channel_database.status(),
    }


@router.post("/database/save")
async def save_database() -> dict[str, Any]:
    store = channel_database.active()
    if store is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The channel database is off. Set DATABASE_CHANNEL_ID to turn it on.",
        )
    try:
        await store.save()
    except channel_database.ChannelDatabaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc
    return store.status()


# -- tutors ------------------------------------------------------------------


def _tutor_row(tutor: Tutor) -> dict[str, Any]:
    return {
        "id": tutor.public_tutor_id,
        "name": tutor.name,
        "subjects": tutor.subject_list,
        "areas": tutor.location_list or [tutor.city],
        "status": tutor.status,
        "documents": len(tutor.documents),
        "created_at": _iso(tutor.created_at),
    }


@router.get("/tutors")
def list_tutors(
    session: DbSession,
    state: str = Query(default="", alias="status"),
    q: str = Query(default="", max_length=80),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    stmt = select(Tutor)
    if state == "WAITING":
        stmt = stmt.where(Tutor.status.in_(("PENDING", "DOCUMENTS_SUBMITTED", "UNDER_REVIEW")))
    elif state:
        stmt = stmt.where(Tutor.status == state.upper())
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(Tutor.name.ilike(like), Tutor.phone.ilike(like), Tutor.public_tutor_id.ilike(like))
        )
    return _page(session, stmt, Tutor.id.desc(), page, _tutor_row)


def _tutor(session: Session, tdr_id: str) -> Tutor:
    tutor = tutor_service.get_tutor_by_tdr_id(session, tdr_id.strip().upper())
    if tutor is None:
        raise _not_found("Tutor")
    return tutor


_DETAIL_FIELDS = (
    "phone", "email", "gender", "age", "current_address", "city", "country",
    "education_level", "university", "department", "university_year", "cgpa",
    "entrance_exam_score", "entrance_exam_max_score", "entrance_exam_year",
    "academic_stream", "grade8_exam_average", "grade9_average", "grade10_average",
    "grade11_average", "grade12_average", "english_proficiency",
    "teaching_experience_years", "teaching_experience_description", "bio",
    "teaching_mode", "storage_status",
)  # fmt: skip


@router.get("/tutors/{tdr_id}")
def get_tutor(tdr_id: str, session: DbSession) -> dict[str, Any]:
    tutor = _tutor(session, tdr_id)
    assessment = profile_completion_service.assess(tutor)
    return {
        **_tutor_row(tutor),
        "grades": tutor.grade_list or tutor.level_list,
        "languages": tutor.language_list,
        "details": {field: getattr(tutor, field) for field in _DETAIL_FIELDS},
        "files": [
            {"id": doc.id, "type": doc.document_type, "uploaded_at": _iso(doc.uploaded_at)}
            for doc in tutor.documents
            if doc.telegram_file_id
        ],
        "percentage": assessment.percentage,
        "missing": list(assessment.outstanding),
        "verified_at": _iso(tutor.verified_at),
    }


@router.get("/tutors/{tdr_id}/files/{file_id}")
async def get_file(tdr_id: str, file_id: int, session: DbSession) -> Response:
    """Stream a document out of the Telegram archive."""
    tutor = _tutor(session, tdr_id)
    document = next((doc for doc in tutor.documents if doc.id == file_id), None)
    if document is None or not document.telegram_file_id:
        raise _not_found("File")
    bot = telegram_client.get_bot()
    try:
        if bot is None:
            raise TelegramError("no bot")
        handle = await bot.get_file(document.telegram_file_id)
        buffer = io.BytesIO()
        await handle.download_to_memory(buffer)
    except TelegramError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Telegram did not return this file. Try again in a moment.",
        ) from exc
    content = buffer.getvalue()
    # Decided from the bytes, never the upload's own claim, and anything else is
    # a download: an uploaded page must not run as part of the admin site.
    kind = next(
        (
            mime
            for magic, mime in (
                (b"%PDF", "application/pdf"),
                (b"\xff\xd8\xff", "image/jpeg"),
                (b"\x89PNG", "image/png"),
            )
            if content.startswith(magic)
        ),
        "image/webp" if content[:4] == b"RIFF" and content[8:12] == b"WEBP" else None,
    )
    return Response(
        content=content,
        media_type=kind or "application/octet-stream",
        headers={
            "Content-Disposition": "inline" if kind else "attachment",
            "Cache-Control": "private, no-store",
        },
    )


@router.post("/tutors/{tdr_id}/files/{file_id}/send")
async def send_file(
    tdr_id: str, file_id: int, session: DbSession, admin: Admin
) -> dict[str, Any]:
    """Send a document to the admin's own chat.

    Telegram's in-app browser cannot open a downloaded file; its chats can.
    """
    tutor = _tutor(session, tdr_id)
    document = next((doc for doc in tutor.documents if doc.id == file_id), None)
    if document is None or not document.telegram_file_id:
        raise _not_found("File")
    bot = telegram_client.get_bot()
    caption = f"{document.document_type} • {tutor.public_tutor_id}"
    try:
        if bot is None:
            raise TelegramError("no bot")
        try:
            await bot.send_document(
                chat_id=admin.id, document=document.telegram_file_id, caption=caption
            )
        except BadRequest:
            # Photos are archived as photos, and their ids cannot go as files.
            await bot.send_photo(
                chat_id=admin.id, photo=document.telegram_file_id, caption=caption
            )
    except TelegramError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Telegram could not send this file. Open the bot and press Start, then try again.",
        ) from exc
    return {"sent": True}


@router.post("/tutors/{tdr_id}/status")
async def set_tutor_status(
    tdr_id: str, body: dict[str, Any], session: DbSession, admin: Admin
) -> dict[str, Any]:
    value = TutorStatus(_choice(body.get("status"), TutorStatus, "status"))
    reason = str(body.get("reason") or "").strip()[:500]
    tutor = _tutor(session, tdr_id)
    if tutor.status == value:
        return _tutor_row(tutor)
    tutor_service.update_tutor_status(session, tutor.public_tutor_id, value)
    if value == TutorStatus.VERIFIED:
        tutor.verified_at = utcnow()
        tutor.verified_by = admin.id
    session.commit()

    bot = telegram_client.get_bot()
    try:
        if bot is not None:
            await storage_service.TelegramStorageService(bot).update_tutor_record_status(
                tutor.public_tutor_id
            )
        if value == TutorStatus.VERIFIED:
            await notification_service.notify_tutor_verified(bot, tutor)
            from app.bot.handlers.admin import _notify_strong_matches_for_new_tutor

            await _notify_strong_matches_for_new_tutor(session, SimpleNamespace(bot=bot), tutor)
            session.commit()
        elif value == TutorStatus.REJECTED:
            await notification_service.notify_tutor_rejected(bot, tutor, reason or None)
        elif value == TutorStatus.UNDER_REVIEW:
            await notification_service.notify_tutor_under_review(bot, tutor)
    except Exception:
        session.rollback()
        logger.exception("Status of %s changed but a message failed", tdr_id)
    return _tutor_row(tutor)


@router.post("/tutors/{tdr_id}/message")
async def message_tutor(tdr_id: str, body: dict[str, Any], session: DbSession) -> dict[str, Any]:
    text = str(body.get("message") or "").strip()
    if not text:
        raise _invalid("Write a message first.")
    sent = await notification_service.request_more_info(
        telegram_client.get_bot(), _tutor(session, tdr_id), text[:2000]
    )
    return _sent(sent)


def _sent(sent: bool) -> dict[str, Any]:
    if not sent:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Telegram could not deliver this. The person may have blocked the bot.",
        )
    return {"sent": True}


# -- requests ----------------------------------------------------------------


def _request_row(row: StudentRequest) -> dict[str, Any]:
    return {
        "id": row.public_request_id,
        "parent": row.parent_name,
        "student": row.student_name,
        "contact": student_service.contact_display(row),
        "subject": row.subject,
        "level": row.education_level,
        "mode": row.mode,
        "location": row.location,
        "country": row.country,
        "language": row.preferred_language,
        "schedule": row.schedule,
        "notes": row.additional_requirements,
        "budget": f"{row.budget:g} {row.currency}" if row.budget is not None else None,
        "status": row.status,
        "tutor": row.matched_tutor_id,
        "created_at": _iso(row.created_at),
    }


@router.get("/requests")
def list_requests(
    session: DbSession,
    state: str = Query(default="", alias="status"),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    stmt = select(StudentRequest)
    if state == "WAITING":
        stmt = stmt.where(StudentRequest.status.in_(("NEW", "MATCHED")))
    elif state:
        stmt = stmt.where(StudentRequest.status == state.upper())
    return _page(session, stmt, StudentRequest.id.desc(), page, _request_row)


@router.post("/requests/{request_id}")
def update_request(request_id: str, body: dict[str, Any], session: DbSession) -> dict[str, Any]:
    row = student_service.get_request_by_id(session, request_id.strip().upper())
    if row is None:
        raise _not_found("Request")
    if body.get("tutor"):
        tutor = _tutor(session, str(body["tutor"]))
        if tutor.status != TutorStatus.VERIFIED:
            raise _invalid("Only a verified tutor can be assigned.")
        student_service.assign_tutor(session, row, tutor.public_tutor_id)
    if body.get("status"):
        row.status = _choice(body["status"], RequestStatus, "status")
        row.updated_at = utcnow()
    session.commit()
    return _request_row(row)


# -- jobs --------------------------------------------------------------------


def _job_row(post: JobPost) -> dict[str, Any]:
    return {**job_card(post), "status": post.status, "created_at": _iso(post.created_at)}


def _job(session: Session, reference: str) -> JobPost:
    post = applications.get_job(session, reference)
    if post is None:
        raise _not_found("Job")
    return post


@router.get("/jobs")
def list_jobs(
    session: DbSession,
    state: str = Query(default="", alias="status"),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    stmt = select(JobPost)
    if state:
        stmt = stmt.where(JobPost.status == state.upper())
    data = _page(session, stmt, JobPost.id.desc(), page, _job_row)
    totals = dict(
        session.execute(
            select(JobPost.public_post_id, func.count())
            .join(JobApplication, JobApplication.job_post_id == JobPost.id)
            .where(JobApplication.confirmed_submitted.is_(True))
            .group_by(JobPost.public_post_id)
        ).all()
    )
    for item in data["items"]:
        item["applications"] = totals.get(item["id"], 0)
    return data


@router.post("/jobs", status_code=status.HTTP_201_CREATED)
def create_job(body: dict[str, Any], session: DbSession, admin: Admin) -> dict[str, Any]:
    """Save a draft. Publishing is separate, so a failed post can be retried."""
    fields = (
        "location", "student_level", "tutor_category", "duration", "frequency",
        "subjects", "compensation", "location_id",
    )  # fmt: skip
    try:
        post = job_post_service.create_job_post(
            session, {**{key: body.get(key) for key in fields}, "telegram_user_id": admin.id}
        )
    except job_post_service.JobPostValidationError as exc:
        raise _invalid(str(exc)) from exc
    session.commit()
    return {**_job_row(post), "text": post.generated_text}


@router.post("/jobs/{reference}/publish")
async def publish_job(reference: str, session: DbSession, admin: Admin) -> dict[str, Any]:
    """Post the job to the Telegram jobs channel and open it on the website."""
    from app.bot.handlers.common import resolve_bot_username  # lazy: circular import
    from app.bot.keyboards.job_apply import job_apply_keyboard
    from app.templates.tutor_job_post import to_telegram_html

    post = _job(session, reference)
    if post.is_published:
        return _job_row(post)
    bot = telegram_client.get_bot()
    chat_id = settings.job_post_chat_id or admin.id
    try:
        if bot is None:
            raise TelegramError("no bot")
        message = await bot.send_message(
            chat_id=chat_id,
            text=to_telegram_html(post.generated_text),
            parse_mode=ParseMode.HTML,
            reply_markup=job_apply_keyboard(
                post.public_post_id, await resolve_bot_username(bot)
            ),
        )
    except TelegramError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Telegram did not accept the post. It is saved as a draft; "
            "check that the bot can post in the jobs channel and publish again.",
        ) from exc
    job_post_service.mark_published(session, post, chat_id, message.message_id)
    session.commit()

    try:
        results = job_match_pipeline.run_match_for_job(session, post)
        session.commit()
        await notification_service.notify_admin_job_matches(
            bot, job_match_pipeline.format_report(post, results), post.public_post_id, len(results)
        )
    except Exception:
        session.rollback()
        logger.exception("Matching failed for %s after publishing", post.public_post_id)
    return _job_row(post)


@router.post("/jobs/{reference}/close")
async def close_job(reference: str, session: DbSession) -> dict[str, Any]:
    post = _job(session, reference)
    post.status = str(JobPostStatus.CLOSED)
    post.updated_at = utcnow()
    session.commit()
    bot = telegram_client.get_bot()
    if bot is not None and post.telegram_message_id:
        try:  # take the Apply button off the channel post
            await bot.edit_message_reply_markup(
                chat_id=post.telegram_chat_id, message_id=post.telegram_message_id
            )
        except TelegramError:
            logger.warning("Could not remove the Apply button from %s", post.public_post_id)
    return _job_row(post)


# -- applications ------------------------------------------------------------


def _application_row(row: JobApplication) -> dict[str, Any]:
    return {
        "id": row.id,
        "job": row.job_id,
        "job_title": f"{row.job_post.subjects}, {row.job_post.student_level}",
        "location": row.job_post.location,
        "tutor": row.tutor.public_tutor_id,
        "tutor_name": row.tutor.display_name,
        "tutor_status": row.tutor.status,
        "score": round(100 * row.match_score),
        "status": row.status,
        "submitted_at": _iso(row.submitted_at),
    }


@router.get("/applications")
def list_applications(
    session: DbSession,
    state: str = Query(default="", alias="status"),
    job: str = Query(default=""),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    stmt = select(JobApplication).where(JobApplication.confirmed_submitted.is_(True))
    if state:
        stmt = stmt.where(JobApplication.status == state.upper())
    if job:
        stmt = stmt.where(JobApplication.job_post_id == _job(session, job).id)
    return _page(session, stmt, JobApplication.id.desc(), page, _application_row)


@router.post("/applications/{application_id}/status")
async def set_application_status(
    application_id: int, body: dict[str, Any], session: DbSession
) -> dict[str, Any]:
    value = _choice(
        body.get("status"),
        (
            JobApplicationStatus.UNDER_REVIEW,
            JobApplicationStatus.SHORTLISTED,
            JobApplicationStatus.REJECTED,
        ),
        "status",
    )
    row = session.get(JobApplication, application_id)
    if row is None:
        raise _not_found("Application")
    if row.status == JobApplicationStatus.WITHDRAWN:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="The tutor withdrew this application."
        )
    if row.status != value:
        applications.set_status(session, row, value)
        session.commit()
        await notification_service.notify_tutor_application_status(
            telegram_client.get_bot(), row.tutor.public_tutor_id, row.job_id, value
        )
    return _application_row(row)


# -- support -----------------------------------------------------------------


def _ticket_row(row: SupportTicket) -> dict[str, Any]:
    return {
        "id": row.public_ticket_id,
        "from": row.telegram_user_fullname or row.username or "Unknown",
        "username": row.username,
        "category": row.category,
        "message": row.message,
        "status": row.status,
        "created_at": _iso(row.created_at),
    }


@router.get("/tickets")
def list_tickets(
    session: DbSession,
    state: str = Query(default="", alias="status"),
    page: int = Query(default=1, ge=1),
) -> dict[str, Any]:
    stmt = select(SupportTicket)
    if state:
        stmt = stmt.where(SupportTicket.status == state.upper())
    return _page(session, stmt, SupportTicket.id.desc(), page, _ticket_row)


@router.post("/tickets/{ticket_id}/reply")
async def reply_to_ticket(
    ticket_id: str, body: dict[str, Any], session: DbSession
) -> dict[str, Any]:
    ticket = support_service.find_ticket(session, ticket_id)
    if ticket is None:
        raise _not_found("Message")
    text = str(body.get("message") or "").strip()
    if not text:
        raise _invalid("Write a reply first.")
    _sent(
        await notification_service.send_text(
            telegram_client.get_bot(),
            ticket.telegram_user_id,
            f"💬 <b>Tedor Tutors reply</b> (<code>{ticket.public_ticket_id}</code>)\n\n"
            f"{notification_service._escape(text[:3500])}",
        )
    )
    support_service.set_status(session, ticket, TicketStatus.ANSWERED)
    session.commit()
    return _ticket_row(ticket)


@router.post("/tickets/{ticket_id}/close")
def close_ticket(ticket_id: str, session: DbSession) -> dict[str, Any]:
    ticket = support_service.find_ticket(session, ticket_id)
    if ticket is None:
        raise _not_found("Message")
    support_service.set_status(session, ticket, TicketStatus.CLOSED)
    session.commit()
    return _ticket_row(ticket)


__all__ = ["require_admin", "router"]
