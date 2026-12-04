"""Add remarks column to components, jobs, and spares tables

Revision ID: 0029_add_remarks_columns
Revises: 0028_add_no_extraction_reason
Create Date: 2026-12-04
"""
from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = "0029_add_remarks_columns"
down_revision = "0028_add_no_extraction_reason"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    is_postgres = conn.dialect.name == "postgresql"

    if is_postgres:
        for table_name in ("components", "jobs", "spares"):
            op.execute(f"""
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_name = '{table_name}' AND column_name = 'remarks'
                    ) THEN
                        ALTER TABLE {table_name} ADD COLUMN remarks TEXT;
                    END IF;
                END $$;
            """)
    else:
        for table_name in ("components", "jobs", "spares"):
            op.add_column(table_name, sa.Column("remarks", sa.Text(), nullable=True))


def downgrade() -> None:
    for table_name in ("components", "jobs", "spares"):
        op.drop_column(table_name, "remarks")
