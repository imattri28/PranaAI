from __future__ import annotations

from geoalchemy2 import Geography
from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk


class State(Base, Timestamps):
    """Indian state / union territory. ``code`` follows ISO 3166-2:IN (e.g. "JK")."""

    __tablename__ = "states"
    code: Mapped[str] = mapped_column(String(4), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)


class District(Base, UUIDPk, Timestamps):
    __tablename__ = "districts"
    state_code: Mapped[str] = mapped_column(String(4), ForeignKey("states.code"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(16), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    division: Mapped[str | None] = mapped_column(String(64))
    centroid = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=False))

    __table_args__ = (UniqueConstraint("state_code", "name"),)
