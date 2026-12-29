"""Outbound notifications to admins, tutors and support channels."""

from __future__ import annotations

import html
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session
from telegram import Bot
from telegram.constants import ParseMode
from telegram.error import TelegramError

from app.bot.keyboards.admin import (
    candidate_actions_keyboard,
    match_result_keyboard,
    new_tutor_match_keyboard,
    tutor_review_keyboard,
)
from app.bot.keyboards.job_apply import (
    admin_application_keyboard,
    job_application_admin_keyboard,
)
from app.bot.keyboards.support import support_ticket_keyboard
from app.config import settings
from app.database import session_scope
from app.models import JobPost, StudentRequest, SupportTicket, Tutor
from app.services.currency import format_rate, is_ethiopia
from app.enums import Currency
from app.services import tutor_service

logger = logging.getLogger(__name__)


def _escape(value: Any) -> str:
    """Escape user-supplied text for a Telegram HTML message.

    Kept operator-widened to a dash so an empty value still fills its slot,
    matching the escape used by the conversation handlers.
    """
    text = str("" if value is None else value)
    if not text:
        return "—"
    return html.escape(text, quote=False)


def admin_chat_id() -> int:
    """Operations chat used for admin notifications."""
    return settings.tutor_storage_chat_id


async def _safe_send(bot: Bot | None, chat_id: int | None, text: str, **kwargs: Any) -> bool:
    """Send a message, never raising (Requirement 13.4)."""
    if bot is None or not chat_id:
        logger.warning("Notification skipped: no bot or chat id configured")
        return False
    try:
        await bot.send_message(chat_id=chat_id, text=text, **kwargs)
        return True
    except TelegramError as exc:
        logger.error("Notification delivery failed: %s", type(exc).__name__)
        return False


async def send_text(bot: Bot | None, chat_id: int | None, text: str) -> bool:
    """Send one HTML message; ``False`` when it did not arrive."""
    return await _safe_send(bot, chat_id, text, parse_mode=ParseMode.HTML)


async def notify_admin_new_tutor(
    bot: Bot | None, tutor: Tutor, storage_chat_id: int | None = None
) -> bool:
    """Requirement 5.1: application summary with inline review actions."""
    rate = format_rate(
        tutor.etb_rate if is_ethiopia(tutor.country) else tutor.usd_rate,
        Currency.ETB if is_ethiopia(tutor.country) else Currency.USD,
    )
    text = (
        "🆕 <b>New tutor application</b>\n\n"
        f"TDR ID: <code>{tutor.public_tutor_id}</code>\n"
        f"Name: {_escape(tutor.name)}\n"
        f"Display name: {_escape(tutor.display_name)}\n"
        f"Subjects: {_escape(', '.join(tutor.subject_list) or '—')}\n"
        f"Country: {_escape(tutor.country)} ({_escape(tutor.city)})\n"
        f"Teaching mode: {tutor.teaching_mode}\n"
        f"Rate: {rate}\n"
        f"Status: {tutor.status}"
    )
    sent = await _safe_send(
        bot,
        storage_chat_id or admin_chat_id(),
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=tutor_review_keyboard(tutor.public_tutor_id),
    )
    if sent:
        logger.info("Admin notified about new tutor", extra={"tdr_id": tutor.public_tutor_id})
    return sent


async def notify_tutor_verified(bot: Bot | None, tutor: Tutor) -> bool:
    text = (
        "🎉 <b>Congratulations — you are verified!</b>\n\n"
        f"Your TDR ID is <code>{tutor.public_tutor_id}</code>.\n"
        "Students can now find you through the Tedor Tutors platform."
    )
    sent = await _safe_send(
        bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML
    )
    if sent:
        logger.info("Tutor verification notice sent", extra={"tdr_id": tutor.public_tutor_id})
    return sent


async def notify_tutor_rejected(
    bot: Bot | None, tutor: Tutor, reason: str | None = None
) -> bool:
    text = (
        "😔 <b>Application update</b>\n\n"
        f"Your application ({tutor.public_tutor_id}) could not be approved at this time."
    )
    if reason:
        text += f"\n\nReason: {_escape(reason)}"
    text += "\n\nYou are welcome to apply again later."
    sent = await _safe_send(bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML)
    if sent:
        logger.info("Tutor rejection notice sent", extra={"tdr_id": tutor.public_tutor_id})
    return sent


async def notify_tutor_under_review(bot: Bot | None, tutor: Tutor) -> bool:
    text = (
        "⏳ <b>Your application is under review</b>\n\n"
        f"Reference: <code>{tutor.public_tutor_id}</code>\n"
        "Our team is checking your documents and will get back to you shortly."
    )
    return await _safe_send(bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML)


async def request_more_info(bot: Bot | None, tutor: Tutor, message: str) -> bool:
    """Requirement 5.4: send the admin's message to the tutor."""
    text = (
        "📩 <b>Tedor Tutors needs more information</b>\n\n"
        f"{_escape(message)}\n\n"
        f"Reference: <code>{tutor.public_tutor_id}</code>\n"
        "Reply to this message and your answer goes straight to our team."
    )
    sent = await _safe_send(bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML)
    if sent:
        logger.info(
            "More-information request sent", extra={"tdr_id": tutor.public_tutor_id}
        )
    return sent


async def notify_support_ticket(
    bot: Bot | None,
    ticket: SupportTicket,
    admin_chat: int | None = None,
) -> bool:
    """Requirement 8.3: forward the ticket and notify the admin chat."""
    text = (
        "🛠 <b>New support ticket</b>\n\n"
        f"Ticket: <code>{ticket.public_ticket_id}</code>\n"
        f"Category: {ticket.category}\n"
        f"From: {_escape(ticket.telegram_user_fullname or ticket.username or 'unknown')}\n\n"
        f"{_escape(ticket.message)}"
    )
    sent = await _safe_send(
        bot,
        admin_chat or admin_chat_id(),
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=support_ticket_keyboard(ticket.public_ticket_id),
    )
    if sent:
        logger.info("Support ticket notification sent")
    return sent


async def notify_admin_tutor_selected(
    bot: Bot | None, request: StudentRequest, tutor: Tutor
) -> bool:
    """Requirement 7.4: admin is told which tutor a parent picked."""
    text = (
        "🙋 <b>Student tutor selection</b>\n\n"
        f"Request: <code>{request.public_request_id}</code>\n"
        f"Parent: {_escape(request.parent_name)}\n"
        f"Student: {_escape(request.student_name)}\n"
        f"Subject: {_escape(request.subject)}\n"
        f"Selected tutor: {tutor.public_tutor_id} — {_escape(tutor.display_name)}"
    )
    return await _safe_send(bot, admin_chat_id(), text, parse_mode=ParseMode.HTML)


async def notify_admin_student_request(
    bot: Bot | None, request: StudentRequest
) -> bool:
    budget = "—"
    if request.budget is not None:
        budget = f"{request.budget:g} {request.currency}"
    text = (
        "🔎 <b>New tutor request</b>\n\n"
        f"Request: <code>{request.public_request_id}</code>\n"
        f"Parent: {_escape(request.parent_name)}\n"
        f"Country: {_escape(request.country)}\n"
        f"Subject: {_escape(request.subject)}\n"
        f"Level: {_escape(request.education_level)}\n"
        f"Mode: {request.mode}\n"
        f"Budget: {budget}"
    )
    return await _safe_send(bot, admin_chat_id(), text, parse_mode=ParseMode.HTML)


async def notify_user_no_match(bot: Bot | None, request: StudentRequest) -> bool:
    text = (
        "😔 <b>No matching tutors yet</b>\n\n"
        f"Reference: <code>{request.public_request_id}</code>\n"
        "Our team has been notified and will contact you shortly."
    )
    return await _safe_send(bot, request.telegram_user_id, text, parse_mode=ParseMode.HTML)


async def notify_admin_match_candidates(
    bot: Bot | None,
    results: list,
    post_id: str,
) -> None:
    """Send one message per candidate with its action keyboard (§19)."""
    from app.services.job_match_pipeline import format_candidate_card

    for result in results:
        await _safe_send(
            bot,
            admin_chat_id(),
            format_candidate_card(result),
            parse_mode=ParseMode.HTML,
            reply_markup=candidate_actions_keyboard(post_id, result.public_tutor_id),
        )


async def notify_admin_job_matches(
    bot: Bot | None,
    report_text: str,
    post_id: str,
    count: int,
) -> bool:
    """Deliver the explainable top-N report to the admin (sections 17, 18)."""
    text = report_text
    if len(text) > 4000:
        text = report_text[:3950] + "\n\n…"
    sent = await _safe_send(
        bot,
        admin_chat_id(),
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=match_result_keyboard(post_id, count),
    )
    if sent:
        logger.info("Admin notified of job matches", extra={"post_id": post_id})
    return sent


async def notify_admin_new_tutor_match(
    bot: Bot | None,
    tutor: Tutor,
    post: JobPost,
    percentage: int,
) -> bool:
    """A freshly verified tutor is a strong match for an open job (§22)."""
    text = (
        "🆕 <b>New strong tutor match found</b>\n\n"
        f"Job: <code>{post.public_post_id}</code> — {post.student_level} {post.subjects}\n"
        f"Tutor: <code>{tutor.public_tutor_id}</code> — {_escape(tutor.display_name)}\n"
        f"Score: <b>{percentage}%</b>"
    )
    return await _safe_send(
        bot,
        admin_chat_id(),
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=new_tutor_match_keyboard(tutor.public_tutor_id, post.public_post_id),
    )


async def notify_admin_job_apply_interest(
    bot: Bot | None, tutor: Tutor, post: JobPost
) -> bool:
    """A tutor pressed Apply but has not submitted their candidacy yet.

    Deliberately quieter than :func:`notify_admin_job_application`: this is
    interest, not a submission. Every later press is a no-op that produces no
    notification, because the application row already exists.
    """
    text = (
        "👆 <b>Job interest recorded</b>\n\n"
        f"Job: <code>{post.public_post_id}</code> — {post.student_level} {post.subjects}\n"
        f"Tutor: <code>{tutor.public_tutor_id}</code> — {_escape(tutor.display_name)}\n"
        f"Profile: {tutor.status}\n\n"
        "The tutor has not submitted an application yet — we will tell you when "
        "they do."
    )
    sent = await _safe_send(
        bot,
        admin_chat_id(),
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=job_application_admin_keyboard(post.public_post_id),
    )
    if sent:
        logger.info(
            "Admin notified of job interest",
            extra={"post_id": post.public_post_id, "tdr_id": tutor.public_tutor_id},
        )
    return sent


async def notify_admin_job_application(bot: Bot | None, state: dict[str, Any]) -> bool:
    """A tutor has completed and submitted an application for one job.

    Takes the plain-application state dict gathered inside the caller's session
    rather than the ORM object, so no relationship is touched after that session
    is closed.

    No phone numbers, academic documents or file references are included here:
    this notification reaches the admin chat, but the design rule is that a
    submitted application exposes only references, with the documents read
    through the existing admin review screens.
    """
    text = (
        "📩 <b>New job application submitted</b>\n\n"
        f"Job: <code>{state['job_id']}</code>\n"
        f"Tutor: <code>{state['tdr_id']}</code> — {_escape(state['display_name'])}\n"
        f"Tutor status: {state['tutor_status']}\n"
        f"Fit score: <b>{100 * state['match_score']:.0f}%</b>\n"
        f"Submitted: {state['submitted_at'] or '—'}"
    )
    if state.get("recommendation"):
        text += "\n\n<b>Why we recommended this tutor:</b>\n" + _short_reasons(
            state["recommendation"]
        )
    sent = await _safe_send(
        bot,
        admin_chat_id(),
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=admin_application_keyboard(
            state["id"], state["job_id"], state["tdr_id"], state["status"]
        ),
    )
    if sent:
        logger.info(
            "Admin notified of submitted job application",
            extra={"post_id": state["job_id"], "tdr_id": state["tdr_id"]},
        )
    return sent


def _short_reasons(recommendation: str) -> str:
    """The reason lines from a stored recommendation, capped for a chat message."""
    lines = [
        line.strip()
        for line in str(recommendation).splitlines()
        if line.strip().startswith(("•", "⚠️"))
    ]
    if not lines:
        return ""
    return "\n".join(lines[:6])


async def notify_tutor_application_submitted(
    bot: Bot | None, tdr_id: str, telegram_user_id: int, state: dict[str, Any]
) -> bool:
    """Confirm to the tutor that their application for this job is in.

    ``telegram_user_id`` is resolved by the caller so this never has to load a
    ``Tutor`` row of its own.
    """
    text = (
        "✅ <b>Your application has been submitted.</b>\n\n"
        f"Job: <code>{state['job_id']}</code>\n"
        f"Fit score: <b>{100 * state['match_score']:.0f}%</b>\n\n"
        "Our team reviews every application. Submitting is not a guarantee of "
        "an interview, and you will hear from us either way.\n\n"
        f"Your tutor reference is <code>{tdr_id}</code>."
    )
    return await _safe_send(bot, telegram_user_id, text, parse_mode=ParseMode.HTML)


async def notify_tutor_application_status(
    bot: Bot | None,
    tdr_id: str,
    job_reference: str,
    status: Any,
) -> bool:
    """Tell a tutor where an application stands after an admin moved it."""
    from app.services import job_application_service as applications

    label = applications.status_label(str(status))
    text = (
        f"📢 <b>Update on your application for <code>{_escape(job_reference)}</code></b>\n\n"
        f"Status: <b>{_escape(label)}</b>\n\n"
        f"Your tutor reference is <code>{tdr_id}</code>. Use /support if you "
        "have any questions."
    )
    if bot is None:  # pragma: no cover - no bot configured
        return False
    with session_scope() as session:
        tutor = tutor_service.get_tutor_by_tdr_id(session, tdr_id)
        if tutor is None:  # pragma: no cover - defensive
            return False
        return await _safe_send(
            bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML
        )


async def notify_tutor_selected(bot: Bot | None, tutor: Tutor, post: JobPost) -> bool:
    text = (
        "🎉 <b>Good news!</b>\n\n"
        f"You were selected for the tutoring job <code>{post.public_post_id}</code> "
        f"({post.student_level}, {post.subjects}).\n"
        "Our team will contact you with the details."
    )
    return await _safe_send(bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML)


async def notify_tutor_shortlisted(bot: Bot | None, tutor: Tutor, post: JobPost) -> bool:
    text = (
        "⭐ <b>You are shortlisted!</b>\n\n"
        f"You were shortlisted for job <code>{post.public_post_id}</code>. "
        "Our team may contact you soon."
    )
    return await _safe_send(bot, tutor.telegram_user_id, text, parse_mode=ParseMode.HTML)


def find_ticket_by_admin_message(
    session: Session, message_id: int | None
) -> SupportTicket | None:
    """Locate the ticket behind an admin chat message (for reply relay)."""
    if message_id is None:
        return None
    return session.execute(
        select(SupportTicket).where(SupportTicket.admin_message_id == message_id)
    ).scalars().first()


def find_tutor_by_admin_message(session: Session, message_id: int | None) -> Tutor | None:
    """Locate the tutor behind an admin notification message."""
    if message_id is None:
        return None
    tdr = session.execute(
        select(Tutor).where(Tutor.telegram_storage_message_id == message_id)
    ).scalars().first()
    return tdr


__all__ = [
    "admin_chat_id",
    "find_ticket_by_admin_message",
    "find_tutor_by_admin_message",
    "notify_admin_job_application",
    "notify_admin_job_apply_interest",
    "notify_admin_job_matches",
    "notify_admin_match_candidates",
    "notify_admin_new_tutor",
    "notify_admin_new_tutor_match",
    "notify_admin_student_request",
    "notify_admin_tutor_selected",
    "notify_support_ticket",
    "notify_tutor_application_status",
    "notify_tutor_application_submitted",
    "notify_tutor_rejected",
    "notify_tutor_selected",
    "notify_tutor_shortlisted",
    "notify_tutor_under_review",
    "notify_tutor_verified",
    "notify_user_no_match",
    "request_more_info",
]