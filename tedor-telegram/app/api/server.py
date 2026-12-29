"""FastAPI application factory (Requirements 10.6, 12.3, 13.x)."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from app import __version__

# Loaded before the routes on purpose. ``notification_service`` and the bot
# package import each other, and only this order resolves: reaching the service
# first raised ImportError inside the routes, which caught it and dropped every
# admin notification whenever the API ran without the bot.
import app.bot  # noqa: F401  isort: skip
from app.api.routes import account, admin, health, jobs, locations, miniapp, public, tutors
from app.config import BASE_DIR, settings
from app.database import init_db
from app.logging_config import configure_logging

logger = logging.getLogger(__name__)

DESCRIPTION = (
    "The Tedor Tutors website and its API. Public routes never expose private "
    "data (Telegram IDs, phone numbers, emails, chat IDs)."
)

#: The built website (``cd mini-app && npm run build``).
WEB_DIR = BASE_DIR / "mini-app" / "dist"


class WebFiles(StaticFiles):
    """The website, with caching that never strands anyone on an old version.

    Built files carry a content hash in their name and can be kept forever; the
    page that names them must be checked every time.
    """

    def file_response(self, *args: Any, **kwargs: Any) -> Response:
        response = super().file_response(*args, **kwargs)
        is_asset = "/assets/" in str(args[0]) if args else False
        response.headers["Cache-Control"] = (
            "public, max-age=31536000, immutable" if is_asset else "no-cache"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response


def create_app() -> FastAPI:
    """Build the FastAPI application."""
    configure_logging(settings.log_level)

    application = FastAPI(
        title="Tedor Tutors API",
        description=DESCRIPTION,
        version=__version__,
        docs_url="/docs",
        openapi_url="/openapi.json",
    )

    origins = settings.api_cors_origins or ["*"]
    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
        allow_headers=["*"],
    )

    application.include_router(health.router)
    application.include_router(tutors.router)
    application.include_router(jobs.router)
    application.include_router(locations.router)
    application.include_router(miniapp.router)
    application.include_router(public.router)
    application.include_router(account.router)
    application.include_router(admin.router)

    @application.get("/login", include_in_schema=False)
    def _old_login_link() -> RedirectResponse:
        return RedirectResponse("/#screen=login")

    # Last, because it answers every path nothing above claimed.
    if (WEB_DIR / "index.html").exists():
        application.mount("/", WebFiles(directory=WEB_DIR, html=True), name="web")
    else:
        logger.warning("Website not built: run `npm run build` in mini-app/")

    @application.on_event("startup")
    def _startup() -> None:
        init_db()
        logger.info("REST API ready")

    return application


app = create_app()


__all__ = ["app", "create_app"]