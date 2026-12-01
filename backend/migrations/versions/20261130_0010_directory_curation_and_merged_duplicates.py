"""directory curation and merged duplicates

Real-hospital listings gain verified details from official sources (with per-field provenance), an emergency
phone, the list of OpenStreetMap elements that describe the same facility, and a pointer from a duplicate to the
listing it was merged into. Listings may also come from the curated dataset alone (source CURATED).

Revision ID: 0010
Revises: 0009
Create Date: 2026-11-30 18:00:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = '0010'
down_revision = '0009'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('directory_facilities', sa.Column('emergency_phone', sa.String(length=40), nullable=True))
    op.add_column('directory_facilities', sa.Column('osm_refs', postgresql.JSONB(astext_type=sa.Text()),
                                                    server_default=sa.text("'[]'::jsonb"), nullable=False))
    op.add_column('directory_facilities', sa.Column('curation', postgresql.JSONB(astext_type=sa.Text()),
                                                    nullable=True))
    op.add_column('directory_facilities', sa.Column('merged_into_id', sa.UUID(), nullable=True))
    op.create_foreign_key(op.f('fk_directory_facilities_merged_into_id_directory_facilities'), 'directory_facilities',
                          'directory_facilities', ['merged_into_id'], ['id'], ondelete='SET NULL')
    op.drop_constraint(op.f('ck_directory_facilities_source_valid'), 'directory_facilities', type_='check')
    op.create_check_constraint(op.f('ck_directory_facilities_source_valid'), 'directory_facilities',
                               "source IN ('OSM', 'CURATED')")


def downgrade() -> None:
    op.execute("DELETE FROM directory_facilities WHERE source = 'CURATED'")
    op.drop_constraint(op.f('ck_directory_facilities_source_valid'), 'directory_facilities', type_='check')
    op.create_check_constraint(op.f('ck_directory_facilities_source_valid'), 'directory_facilities',
                               "source IN ('OSM')")
    op.drop_constraint(op.f('fk_directory_facilities_merged_into_id_directory_facilities'), 'directory_facilities',
                       type_='foreignkey')
    op.drop_column('directory_facilities', 'merged_into_id')
    op.drop_column('directory_facilities', 'curation')
    op.drop_column('directory_facilities', 'osm_refs')
    op.drop_column('directory_facilities', 'emergency_phone')
