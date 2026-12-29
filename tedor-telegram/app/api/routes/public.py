"""What anyone may see on the website without signing in.

Responses are built field by field. Contact details, addresses, exam scores,
Telegram identifiers and documents are never included.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.database import get_db
from app.enums import JobPostStatus, TutorStatus
from app.models import JobPost, Tutor
from app.services import location_registry_service, location_service, search_service

router = APIRouter(prefix="/api/public", tags=["public"])
DbSession = Annotated[Session, Depends(get_db)]


def tutor_card(tutor: Tutor) -> dict[str, Any]:
    return {
        "id": tutor.public_tutor_id,
        "name": tutor.display_name,
        "subjects": tutor.subject_list,
        "grades": tutor.grade_list or tutor.level_list,
        "languages": tutor.language_list,
        "mode": tutor.teaching_mode,
        "areas": tutor.location_list,
        "city": tutor.city,
        "experience_years": tutor.teaching_experience_years or tutor.experience_years or 0,
        "university": tutor.university,
        "department": tutor.department,
        "has_photo": bool(tutor.profile_photo_file_id),
    }


def job_card(post: JobPost) -> dict[str, Any]:
    return {
        "id": post.public_post_id,
        "subjects": post.subjects,
        "level": post.student_level,
        "location": post.location,
        "duration": post.duration,
        "frequency": post.frequency,
        "compensation": post.compensation,
        "category": post.tutor_category,
        "published_at": post.published_at.isoformat() if post.published_at else None,
    }


def _verified() -> Any:
    return select(Tutor).where(Tutor.status == str(TutorStatus.VERIFIED))


def _published() -> Any:
    return select(JobPost).where(
        JobPost.status == str(JobPostStatus.PUBLISHED), JobPost.published_at.is_not(None)
    )


def _count(session: Session, stmt: Any) -> int:
    return int(session.execute(select(func.count()).select_from(stmt.subquery())).scalar_one())


@router.get("/home")
def home(session: DbSession) -> dict[str, Any]:
    return {
        "verified_tutors": _count(session, _verified()),
        "open_jobs": _count(session, _published()),
        "bot_username": settings.bot_username.lstrip("@"),
    }


@router.get("/areas")
def search_areas(session: DbSession, q: str = Query(min_length=2, max_length=80)) -> dict[str, Any]:
    """Area suggestions from our own directory, so typing needs no sign-in and
    spends none of the geocoding quota."""
    return {"areas": area_matches(session, q)}


def area_matches(session: Session, text: str, limit: int = 8) -> list[dict[str, Any]]:
    return [
        {
            "id": row.id,
            "name": row.name,
            "normalizedName": row.normalized_name,
            "city": row.city,
            "latitude": row.latitude,
            "longitude": row.longitude,
        }
        for row in location_registry_service.search_locations(session, text, limit=limit)
    ]


@router.get("/tutors")
def list_tutors(
    session: DbSession,
    q: str = Query(default="", max_length=80),
    subject: str = Query(default="", max_length=80),
    grade: str = Query(default="", max_length=80),
    mode: str = Query(default="", max_length=20),
    area: str = Query(default="", max_length=80),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=12, ge=1, le=50),
) -> dict[str, Any]:
    """Verified tutors matching every filter that was given."""
    tutors = (
        session.execute(
            _verified()
            .options(
                selectinload(Tutor.subjects),
                selectinload(Tutor.grades),
                selectinload(Tutor.levels),
                selectinload(Tutor.languages),
                selectinload(Tutor.tutoring_locations),
            )
            .order_by(Tutor.verified_at.desc().nulls_last(), Tutor.id.desc())
        )
        .scalars()
        .all()
    )
    words = q.casefold().split()
    wanted_area = location_service.normalize_location(area) if area.strip() else None

    def fits(tutor: Tutor) -> bool:
        if subject and subject.casefold() not in {s.casefold() for s in tutor.subject_list}:
            return False
        if grade and not search_service.levels_overlap(
            grade, tutor.grade_list + tutor.level_list
        ):
            return False
        if mode and not search_service.mode_matches(tutor.teaching_mode, mode):
            return False
        if wanted_area and not any(wanted_area in a for a in tutor.normalized_location_list):
            return False
        if words:
            text = " ".join(
                [
                    tutor.display_name,
                    tutor.public_tutor_id,
                    tutor.university or "",
                    tutor.department or "",
                    *tutor.subject_list,
                    *tutor.location_list,
                ]
            ).casefold()
            return all(word in text for word in words)
        return True

    found = [tutor for tutor in tutors if fits(tutor)]
    start = (page - 1) * page_size
    return {
        "items": [tutor_card(tutor) for tutor in found[start : start + page_size]],
        "total": len(found),
        "page": page,
        "pages": max(1, -(-len(found) // page_size)),
    }


@router.get("/tutors/{tdr_id}")
def get_tutor(tdr_id: str, session: DbSession) -> dict[str, Any]:
    tutor = session.execute(
        _verified().where(Tutor.public_tutor_id == tdr_id.strip().upper())
    ).scalar_one_or_none()
    if tutor is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tutor not found")
    return {
        **tutor_card(tutor),
        "bio": tutor.bio or "",
        "experience": tutor.teaching_experience_description or "",
        "education_level": tutor.education_level,
        "english": tutor.english_proficiency,
    }


@router.get("/jobs")
def list_jobs(
    session: DbSession,
    q: str = Query(default="", max_length=80),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
) -> dict[str, Any]:
    stmt = _published()
    for word in q.split():
        like = f"%{word}%"
        stmt = stmt.where(
            JobPost.subjects.ilike(like)
            | JobPost.location.ilike(like)
            | JobPost.student_level.ilike(like)
            | JobPost.public_post_id.ilike(like)
        )
    total = _count(session, stmt)
    posts = session.execute(
        stmt.order_by(JobPost.published_at.desc(), JobPost.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).scalars()
    return {
        "items": [job_card(post) for post in posts],
        "total": total,
        "page": page,
        "pages": max(1, -(-total // page_size)),
    }


@router.get("/jobs/{reference}")
def get_job(reference: str, session: DbSession) -> dict[str, Any]:
    post = session.execute(
        _published().where(JobPost.public_post_id == reference.strip().upper())
    ).scalar_one_or_none()
    if post is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="This job is closed or does not exist."
        )
    return job_card(post)


__all__ = ["job_card", "router", "tutor_card"]
