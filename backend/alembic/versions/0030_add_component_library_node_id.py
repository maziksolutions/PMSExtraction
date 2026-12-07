"""Add library_node_id to components for 1:1 library mapping without deduplication

Revision ID: 0030_add_component_library_node_id
Revises: 0029_add_remarks_columns
Create Date: 2026-12-07
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

# revision identifiers, used by Alembic.
revision = "0030_add_component_library_node_id"
down_revision = "0029_add_remarks_columns"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    is_postgres = conn.dialect.name == "postgresql"

    if is_postgres:
        op.execute("""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'components' AND column_name = 'library_node_id'
                ) THEN
                    ALTER TABLE components ADD COLUMN library_node_id UUID;
                END IF;
            END $$;
        """)
        op.execute(
            "CREATE INDEX IF NOT EXISTS ix_components_library_node_id ON components (library_node_id);"
        )
        op.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_components_vessel_library_node "
            "ON components (vessel_id, library_node_id) "
            "WHERE library_node_id IS NOT NULL AND is_deleted = false;"
        )
    else:
        op.add_column("components", sa.Column("library_node_id", UUID(as_uuid=True), nullable=True))
        op.create_index("ix_components_library_node_id", "components", ["library_node_id"])


def downgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name == "postgresql":
        op.execute("DROP INDEX IF EXISTS uq_components_vessel_library_node;")
    op.drop_index("ix_components_library_node_id", table_name="components")
    op.drop_column("components", "library_node_id")
