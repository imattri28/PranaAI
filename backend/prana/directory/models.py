from __future__ import annotations

import uuid
from datetime import datetime

from geoalchemy2 import Geography
from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, UUIDPk

DIRECTORY_SOURCES = ("OSM", "CURATED")  # CURATED: from official sources only (see curated_jk.py)


class DirectoryFacility(Base, UUIDPk):
    """A real hospital listed from public data (OpenStreetMap), NOT onboarded to Prana AI.

    Deliberately separate from ``hospitals`` (tenants): it has no staff, no portal and no availability. The product
    shows it as "listed, not connected — call before going". When the hospital onboards, ``linked_hospital_id``
    points to its tenant row and the listing is no longer shown separately.

    Details may be corrected from official sources (``curated_jk.py``); ``curation`` then records, per field, the
    page it was read from and when. The same facility mapped twice is kept once: the other row is inactive and
    ``merged_into_id`` points at the listing that represents it.
    """

    __tablename__ = "directory_facilities"
    source: Mapped[str] = mapped_column(String(8), nullable=False, default="OSM")
    # OSM element "n123" / "w456" / "r789", or "c:<key>" for a listing that exists only in the curated dataset
    source_ref: Mapped[str] = mapped_column(String(24), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    facility_type: Mapped[str] = mapped_column(String(32), nullable=False)  # derived from name/tags; a hint only
    ownership: Mapped[str | None] = mapped_column(String(16))  # PUBLIC | PRIVATE | TRUST | None (unknown)
    district_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("districts.id"), nullable=False,
                                                   index=True)
    location = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=True), nullable=False)
    address: Mapped[str | None] = mapped_column(String(300))
    phone: Mapped[str | None] = mapped_column(String(40))
    emergency_phone: Mapped[str | None] = mapped_column(String(40))  # only from a verified official source
    website: Mapped[str | None] = mapped_column(String(300))
    emergency: Mapped[bool | None] = mapped_column(Boolean)  # OSM emergency=yes/no; None = not stated
    tags: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)  # the OSM tags we read, for audit
    # Every OSM element that describes this facility (a building outline and a point, say); the first is source_ref.
    osm_refs: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    # Provenance of details corrected from official sources: {"key", "dataset", "verified_on", "fields": {field:
    # {"source": url, "note"?}}, "cleared"?, "hidden"?, "notes"?}. None = OpenStreetMap data only.
    curation: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    merged_into_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("directory_facilities.id", ondelete="SET NULL"))
    linked_hospital_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="SET NULL"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (CheckConstraint("source IN ('OSM', 'CURATED')", name="source_valid"),)
