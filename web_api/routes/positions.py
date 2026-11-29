"""Teach Point routes reusing PositionManager with real-data protection."""
from __future__ import annotations

import asyncio
from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.position_manager import PositionStoreError
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context
from web_api.schemas import (
    PositionCreateRequest,
    PositionDeleteResponse,
    PositionDetailResponse,
    PositionItemSchema,
    PositionListResponse,
)

router = APIRouter(prefix='/positions', tags=['positions'])


def _find_position(positions: list[dict], position_id: str) -> tuple[int, dict] | None:
    folded = position_id.strip().casefold()
    for idx, item in enumerate(positions):
        if item['name'].casefold() == folded:
            return idx, item
    if position_id.isdigit():
        idx = int(position_id)
        if 0 <= idx < len(positions):
            return idx, positions[idx]
    return None


@router.get('', response_model=PositionListResponse)
async def list_positions(
    driver: str | None = Query(default=None, pattern='^(mock|fairino)$'),
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    try:
        items = await asyncio.to_thread(container.telemetry_service.run_serialized, container.service.list_positions, driver)
    except PositionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    schemas = [PositionItemSchema(id=idx, **item) for idx, item in enumerate(items)]
    return PositionListResponse(request_id=ctx.request_id, count=len(schemas), positions=schemas)


@router.get('/{position_id}', response_model=PositionDetailResponse)
async def get_position(
    position_id: str,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    try:
        items = await asyncio.to_thread(container.telemetry_service.run_serialized, container.service.list_positions, None)
    except PositionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    found = _find_position(items, position_id)
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f'Position {position_id!r} not found.')
    idx, item = found
    return PositionDetailResponse(request_id=ctx.request_id, position=PositionItemSchema(id=idx, **item))


@router.post('', response_model=PositionDetailResponse, status_code=status.HTTP_201_CREATED)
async def create_mock_position(
    body: PositionCreateRequest,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    driver_name = container.config['driver']
    container.authorizer.authorize_mock_position_mutation(ctx, driver_name)

    def _capture():
        # Protect any pre-existing real fairino positions from being overwritten by mock capture.
        existing = container.service.list_positions(None)
        folded = body.name.strip().casefold()
        for item in existing:
            if item['name'].casefold() == folded and item.get('driver') != 'mock':
                raise PermissionError('Cannot overwrite a non-mock Teach Point snapshot.')
        return container.service.capture_position(body.name, overwrite=body.overwrite)

    try:
        saved = await asyncio.to_thread(container.telemetry_service.run_serialized, _capture)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except FileExistsError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PositionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    return PositionDetailResponse(request_id=ctx.request_id, position=PositionItemSchema(**saved))


@router.delete('/{position_id}', response_model=PositionDeleteResponse)
async def delete_mock_position(
    position_id: str,
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    driver_name = container.config['driver']
    container.authorizer.authorize_mock_position_mutation(ctx, driver_name)

    def _delete():
        items = container.service.list_positions(None)
        found = _find_position(items, position_id)
        if found is None:
            raise KeyError(f'Position {position_id!r} not found.')
        _idx, item = found
        if item.get('driver') != 'mock':
            raise PermissionError('Cannot delete a non-mock Teach Point snapshot via Web API.')
        return container.service.delete_position(item['name'])

    try:
        res = await asyncio.to_thread(container.telemetry_service.run_serialized, _delete)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except PositionStoreError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    return PositionDeleteResponse(request_id=ctx.request_id, deleted=res['deleted'])
