"""Add extraction_order column to components, jobs, and spares

Revision ID: 0031_add_extraction_order
Revises: 0030_add_component_library_node_id
Create Date: 2026-12-17
"""
from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = "0031_add_extraction_order"
down_revision = "0030_add_component_library_node_id"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    is_postgres = conn.dialect.name == "postgresql"

    if is_postgres:
        for tbl in ("components", "jobs", "spares"):
            op.execute(f"""
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_name = '{tbl}' AND column_name = 'extraction_order'
                    ) THEN
                        ALTER TABLE {tbl} ADD COLUMN extraction_order INTEGER NULL;
                    END IF;
                END $$;
            """)
            op.execute(f"""
                WITH ordered AS (
                    SELECT id,
                           ROW_NUMBER() OVER (
                               PARTITION BY vessel_id, source_manual_id
                               ORDER BY page_reference ASC NULLS LAST, created_at ASC, id ASC
                           ) AS rn
                    FROM {tbl}
                    WHERE extraction_order IS NULL
                )
                UPDATE {tbl} t
                SET extraction_order = o.rn
                FROM ordered o
                WHERE t.id = o.id;
            """)
    else:
        for tbl in ("components", "jobs", "spares"):
            op.add_column(tbl, sa.Column("extraction_order", sa.Integer(), nullable=True))


def downgrade() -> None:
    for tbl in ("spares", "jobs", "components"):
        op.drop_column(tbl, "extraction_order")
