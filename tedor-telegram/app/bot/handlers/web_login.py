"""Approve a website sign-in from Telegram.

The website shows a two-digit number and a link to ``/start login_<secret>``.
Nothing is approved by opening the link: the person must press Sign in after
comparing the number, so a link forwarded by somebody else does not hand that
person their account.
"""

from __future__ import annotations

from typing import Any

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ParseMode
from telegram.ext import CallbackQueryHandler, CommandHandler, ContextTypes, filters

from app.bot.handlers.common import answer, safe_edit, safe_reply
from app.database import session_scope
from app.services import web_login_service

EXPIRED = "This sign-in link has expired. Go back to the website and try again."


async def login_start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    payload = (context.args or [""])[0]
    link = payload.removeprefix(web_login_service.LINK_PREFIX)
    with session_scope() as session:
        row = web_login_service.find_link(session, link)
        match_code = row.match_code if row is not None else None
    if match_code is None:
        await safe_reply(update, EXPIRED)
        return
    await safe_reply(
        update,
        "🔐 <b>Sign in to the Tedor Tutors website?</b>\n\n"
        f"The website should be showing this number: <b>{match_code}</b>\n\n"
        "If the number is different, or you did not ask to sign in, press "
        "“Not me”.",
        InlineKeyboardMarkup(
            [
                [
                    InlineKeyboardButton("✅ Sign in", callback_data=f"weblogin:ok:{link}"),
                    InlineKeyboardButton("Not me", callback_data=f"weblogin:no:{link}"),
                ]
            ]
        ),
        parse_mode=ParseMode.HTML,
    )


async def login_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await answer(update)
    _, action, link = (update.callback_query.data or "").split(":", 2)
    if action != "ok":
        with session_scope() as session:
            web_login_service.deny_link(session, link)
        await safe_edit(update, "Sign-in cancelled. Nobody was signed in.")
        return
    user = update.effective_user
    with session_scope() as session:
        approved = web_login_service.approve_link(session, link, user.id, user.full_name)
    await safe_edit(
        update, "✅ You are signed in. Go back to the website to continue." if approved else EXPIRED
    )


def build_web_login_handlers() -> list[Any]:
    """Registered first, so a sign-in works even in the middle of a form."""
    return [
        CommandHandler("start", login_start, filters=filters.Regex(r"^/start(@\w+)? login_")),
        CallbackQueryHandler(login_callback, pattern=r"^weblogin:(ok|no):"),
    ]


__all__ = ["build_web_login_handlers", "login_callback", "login_start"]
