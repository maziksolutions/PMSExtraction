from __future__ import annotations

import math
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_password_hash
from app.deps import get_current_user, require_role
from app.models.user import User, UserRole
from app.models.vessel import VesselProject, VesselProjectUser
from app.schemas.user import (
    UserCreate,
    UserListResponse,
    UserResponse,
    UserUpdate,
    UserVesselAssignmentsOut,
    UserVesselAssignmentsUpdate,
)

router = APIRouter()


@router.get(
    "",
    response_model=UserListResponse,
    status_code=status.HTTP_200_OK,
    summary="List all users (super_admin only)",
)
async def list_users(
    _: Annotated[User, Depends(require_role(UserRole.super_admin))],
    db: Annotated[AsyncSession, Depends(get_db)],
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(20, ge=1, le=100, description="Items per page"),
) -> UserListResponse:
    """Return a paginated list of all non-deleted users in the system."""
    base_query = select(User).where(User.is_deleted == False)

    count_result = await db.execute(select(func.count()).select_from(base_query.subquery()))
    total: int = count_result.scalar_one()

    offset = (page - 1) * page_size
    result = await db.execute(base_query.offset(offset).limit(page_size))
    users = list(result.scalars().all())

    return UserListResponse(
        items=[UserResponse.model_validate(u) for u in users],
        total=total,
        page=page,
        page_size=page_size,
        pages=math.ceil(total / page_size) if total > 0 else 1,
    )


@router.post(
    "",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new user (super_admin only)",
)
async def create_user(
    _: Annotated[User, Depends(require_role(UserRole.super_admin))],
    user_data: UserCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Create a new user account. Email must be unique across the entire system."""
    normalized_email = user_data.email.strip()
    existing = await db.execute(
        select(User).where(func.lower(User.email) == normalized_email.lower(), User.is_deleted == False)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"User with email '{normalized_email}' already exists",
        )

    new_user = User(
        tenant_id=user_data.tenant_id,
        email=normalized_email,
        hashed_password=get_password_hash(user_data.password),
        full_name=user_data.full_name,
        role=user_data.role,
    )
    db.add(new_user)
    await db.commit()
    await db.refresh(new_user)
    return UserResponse.model_validate(new_user)


@router.get(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Get the current authenticated user",
)
async def get_me(
    current_user: Annotated[User, Depends(get_current_user)],
) -> UserResponse:
    """Return the profile of the currently authenticated user."""
    return UserResponse.model_validate(current_user)


@router.put(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Update the current authenticated user's profile",
)
async def update_me(
    current_user: Annotated[User, Depends(get_current_user)],
    user_data: UserUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Update editable fields on the current user's profile (not role)."""
    update_fields = user_data.model_dump(exclude_unset=True, exclude={"role", "is_active", "password"})
    for field, value in update_fields.items():
        setattr(current_user, field, value)
    db.add(current_user)
    await db.commit()
    await db.refresh(current_user)
    return UserResponse.model_validate(current_user)


@router.get(
    "/{user_id}",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Get a user by ID (super_admin only)",
)
async def get_user(
    user_id: uuid.UUID,
    _: Annotated[User, Depends(require_role(UserRole.super_admin))],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Retrieve a specific user by their UUID."""
    result = await db.execute(
        select(User).where(User.id == user_id, User.is_deleted == False)
    )
    user: User | None = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return UserResponse.model_validate(user)


@router.put(
    "/{user_id}",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Update a user by ID (super_admin only)",
)
async def update_user(
    user_id: uuid.UUID,
    user_data: UserUpdate,
    _: Annotated[User, Depends(require_role(UserRole.super_admin))],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Update any field on a user, including role and active status."""
    result = await db.execute(
        select(User).where(User.id == user_id, User.is_deleted == False)
    )
    user: User | None = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    update_fields = user_data.model_dump(exclude_unset=True)
    new_password = update_fields.pop("password", None)
    if new_password:
        user.hashed_password = get_password_hash(new_password)
    for field, value in update_fields.items():
        setattr(user, field, value)

    db.add(user)
    await db.commit()
    await db.refresh(user)
    return UserResponse.model_validate(user)


@router.delete(
    "/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    response_model=None,
    summary="Soft-delete a user (super_admin only)",
)
async def delete_user(
    user_id: uuid.UUID,
    current_user: Annotated[User, Depends(require_role(UserRole.super_admin))],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    """Soft-delete a user by setting is_deleted=True. Data is retained."""
    result = await db.execute(
        select(User).where(User.id == user_id, User.is_deleted == False)
    )
    user: User | None = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    if user.id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot delete your own account",
        )

    user.is_deleted = True
    user.is_active = False
    db.add(user)
    await db.commit()


@router.get(
    "/{user_id}/vessels",
    response_model=UserVesselAssignmentsOut,
    status_code=status.HTTP_200_OK,
    summary="List vessel IDs assigned to a user (super_admin only)",
)
async def get_user_vessel_assignments(
    user_id: uuid.UUID,
    _: Annotated[User, Depends(require_role(UserRole.super_admin))],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserVesselAssignmentsOut:
    """Return the list of vessel IDs currently assigned to the given user."""
    user_res = await db.execute(
        select(User).where(User.id == user_id, User.is_deleted == False)
    )
    if user_res.scalar_one_or_none() is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    rows = await db.execute(
        select(VesselProjectUser.vessel_id).where(
            VesselProjectUser.user_id == user_id,
            VesselProjectUser.is_deleted == False,
        )
    )
    return UserVesselAssignmentsOut(user_id=user_id, vessel_ids=list(rows.scalars().all()))


@router.put(
    "/{user_id}/vessels",
    response_model=UserVesselAssignmentsOut,
    status_code=status.HTTP_200_OK,
    summary="Set vessel assignments for a user (super_admin only)",
)
async def update_user_vessel_assignments(
    user_id: uuid.UUID,
    body: UserVesselAssignmentsUpdate,
    _: Annotated[User, Depends(require_role(UserRole.super_admin))],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserVesselAssignmentsOut:
    """Replace the user's assigned vessels with the provided list of vessel IDs."""
    user_res = await db.execute(
        select(User).where(User.id == user_id, User.is_deleted == False)
    )
    user: User | None = user_res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    desired_ids = list(dict.fromkeys(body.vessel_ids))
    if desired_ids:
        valid_res = await db.execute(
            select(VesselProject.id).where(
                VesselProject.id.in_(desired_ids),
                VesselProject.tenant_id == user.tenant_id,
                VesselProject.is_deleted == False,
            )
        )
        valid_set = set(valid_res.scalars().all())
        missing = [str(vid) for vid in desired_ids if vid not in valid_set]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Vessel(s) not found: {', '.join(missing)}",
            )

    existing_res = await db.execute(
        select(VesselProjectUser).where(VesselProjectUser.user_id == user_id)
    )
    existing_by_vessel = {row.vessel_id: row for row in existing_res.scalars().all()}
    desired_set = set(desired_ids)

    for vid, row in existing_by_vessel.items():
        if vid in desired_set:
            row.is_deleted = False
            row.role = user.role.value
        else:
            row.is_deleted = True
        db.add(row)

    for vid in desired_ids:
        if vid not in existing_by_vessel:
            db.add(
                VesselProjectUser(
                    tenant_id=user.tenant_id,
                    vessel_id=vid,
                    user_id=user.id,
                    role=user.role.value,
                )
            )

    await db.commit()
    return UserVesselAssignmentsOut(user_id=user_id, vessel_ids=desired_ids)
