"""Support tickets, for the website. The bot conversation shares the same rows."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.enums import SupportCategory, TicketStatus
from app.models import SupportTicket, utcnow

MAX_MESSAGE_LENGTH = 2000


class SupportError(ValueError):
    """The message cannot be accepted as written."""


def find_ticket(session: Session, ticket_id: str) -> SupportTicket | None:
    return session.execute(
        select(SupportTicket).where(
            SupportTicket.public_ticket_id == str(ticket_id).strip().upper()
        )
    ).scalar_one_or_none()


def create_ticket(
    session: Session, *, telegram_user_id: int, name: str, category: str, message: str,
    username: str = "",
) -> SupportTicket:
    kind = str(category or "").strip().upper()
    if kind not in {str(item) for item in SupportCategory}:
        raise SupportError("Choose what your message is about.")
    text = str(message or "").strip()
    if len(text) < 5:
        raise SupportError("Write a short message so we know how to help.")
    if len(text) > MAX_MESSAGE_LENGTH:
        raise SupportError(f"Keep your message under {MAX_MESSAGE_LENGTH} characters.")
    last = session.execute(
        select(SupportTicket.public_ticket_id).order_by(SupportTicket.id.desc()).limit(1)
    ).scalar_one_or_none()
    ticket = SupportTicket(
        public_ticket_id=f"TKT-{(int(last.split('-')[1]) if last else 0) + 1:06d}",
        telegram_user_id=int(telegram_user_id),
        username=username,
        telegram_user_fullname=name[:160],
        category=kind,
        message=text,
        status=str(TicketStatus.OPEN),
    )
    session.add(ticket)
    session.flush()
    return ticket


def set_status(session: Session, ticket: SupportTicket, status: TicketStatus) -> None:
    ticket.status = str(status)
    ticket.updated_at = utcnow()
    session.flush()


__all__ = ["SupportError", "create_ticket", "find_ticket", "set_status"]
