from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional

from pydantic import BaseModel

from app.models.ingestion import ManualStatus, VirusScanStatus


class ManualOut(BaseModel):
    id: uuid.UUID
    vessel_id: uuid.UUID
    original_filename: str
    file_extension: str
    file_size_bytes: int
    sharepoint_path: Optional[str] = None
    blob_storage_key: Optional[str] = None
    status: ManualStatus
    batch_number: Optional[int] = None
    sequence_number: Optional[int] = None
    error_message: Optional[str] = None
    retry_count: int
    detected_language: Optional[str] = None
    translated: bool
    virus_scan_status: VirusScanStatus
    category: Optional[str] = None
    classification_confidence: Optional[int] = None
    useful_for_extraction: Optional[str] = None
    pages_with_components: Optional[str] = None
    pages_with_jobs: Optional[str] = None
    pages_with_spares: Optional[str] = None
    pages_with_components_printed: Optional[str] = None
    pages_with_jobs_printed: Optional[str] = None
    pages_with_spares_printed: Optional[str] = None
    pages_with_components_physical: Optional[str] = None
    pages_with_jobs_physical: Optional[str] = None
    pages_with_spares_physical: Optional[str] = None
    page_explanations: Optional[str] = None
    reviewer_comments: Optional[str] = None
    supply_type: Optional[str] = None
    target_model: Optional[str] = None
    is_duplicate: bool = False
    duplicate_of_id: Optional[uuid.UUID] = None
    duplicate_of_filename: Optional[str] = None
    duplicate_of_vessel_id: Optional[uuid.UUID] = None
    duplicate_of_vessel_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ManualUpdate(BaseModel):
    category: Optional[str] = None
    useful_for_extraction: Optional[str] = None
    pages_with_components: Optional[str] = None
    pages_with_jobs: Optional[str] = None
    pages_with_spares: Optional[str] = None
    pages_with_components_printed: Optional[str] = None
    pages_with_jobs_printed: Optional[str] = None
    pages_with_spares_printed: Optional[str] = None
    pages_with_components_physical: Optional[str] = None
    pages_with_jobs_physical: Optional[str] = None
    pages_with_spares_physical: Optional[str] = None
    page_explanations: Optional[str] = None
    reviewer_comments: Optional[str] = None
    supply_type: Optional[str] = None
    target_model: Optional[str] = None
    classification_confidence: Optional[int] = None


class ManualPageRefHistoryOut(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    vessel_id: uuid.UUID
    manual_id: uuid.UUID
    changed_by_user_id: Optional[uuid.UUID] = None
    changed_by_name: Optional[str] = None
    change_source: str
    pages_with_components: Optional[str] = None
    pages_with_jobs: Optional[str] = None
    pages_with_spares: Optional[str] = None
    pages_with_components_physical: Optional[str] = None
    pages_with_jobs_physical: Optional[str] = None
    pages_with_spares_physical: Optional[str] = None
    previous_pages_with_components: Optional[str] = None
    previous_pages_with_jobs: Optional[str] = None
    previous_pages_with_spares: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class DeletedManualOut(BaseModel):
    id: uuid.UUID
    vessel_id: uuid.UUID
    original_filename: str
    file_extension: str
    file_size_bytes: int
    category: Optional[str] = None
    classification_confidence: Optional[int] = None
    useful_for_extraction: Optional[str] = None
    pages_with_components: Optional[str] = None
    pages_with_jobs: Optional[str] = None
    pages_with_spares: Optional[str] = None
    pages_with_components_physical: Optional[str] = None
    pages_with_jobs_physical: Optional[str] = None
    pages_with_spares_physical: Optional[str] = None
    page_count: Optional[int] = None
    created_at: datetime
    updated_at: datetime
    manual_extraction_run_count: int = 0
    page_extraction_counts: dict[int, int] = {}
    last_extraction_at: Optional[datetime] = None
    extracted_components_count: int = 0
    extracted_jobs_count: int = 0
    extracted_spares_count: int = 0
    history_snapshot_count: int = 0

    model_config = {"from_attributes": True}
