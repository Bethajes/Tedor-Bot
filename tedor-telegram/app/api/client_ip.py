"""The caller's address, for rate limiting.

``X-Forwarded-For`` is a list each proxy appends to, so only the entries added
by *our* proxies can be believed: anything to their left was typed by the
caller. Reading the first entry, as this app used to, let anyone reset their
rate limit by sending a different made-up address each time.
"""

from __future__ import annotations

from fastapi import Request

from app.config import settings


def client_ip(request: Request) -> str:
    hops = [
        item.strip()
        for item in request.headers.get("x-forwarded-for", "").split(",")
        if item.strip()
    ]
    trusted = settings.trusted_proxy_count
    if hops and trusted > 0:
        return hops[-min(trusted, len(hops))]
    return request.client.host if request.client else "unknown"


__all__ = ["client_ip"]
