"""Robot status, kinematics description, and centralized connection routes."""
from __future__ import annotations

import asyncio
import math
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status

from frontend.fr5_kinematics import FLANGE_OFFSET_Z_M, matrix_to_euler_extrinsic_xyz
from web_api.dependencies import AppContainer, RequestContext, get_container, get_request_context
from web_api.schemas import (
    ConnectionActionResponse,
    DiagnosticsResponse,
    FlangeResponse,
    JointDescription,
    JointsResponse,
    LinkVisualAsset,
    RobotDescriptionResponse,
    RobotStatusResponse,
    TcpResponse,
)

router = APIRouter(prefix='/robot', tags=['robot'])


def _matrix_to_xyz_rpy(mat):
    xyz = [round(float(v), 6) for v in mat[:3, 3]]
    rpy_deg = matrix_to_euler_extrinsic_xyz(mat[:3, :3])
    rpy_rad = [round(math.radians(v), 6) for v in rpy_deg]
    return xyz, rpy_rad


@router.get('/status', response_model=RobotStatusResponse)
def get_robot_status(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    return RobotStatusResponse(request_id=ctx.request_id, **snap)


@router.get('/joints', response_model=JointsResponse)
def get_robot_joints(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    joints_deg = snap.get('joints_deg') if snap.get('connected') and not snap.get('stale', True) else None
    joints_rad = [round(math.radians(v), 6) for v in joints_deg] if joints_deg is not None else None
    return JointsResponse(
        request_id=ctx.request_id,
        connected=bool(snap.get('connected')),
        stale=bool(snap.get('stale', True)),
        host_freshness=snap.get('host_freshness', 'unavailable'),
        controller_freshness=snap.get('controller_freshness', 'unknown'),
        joint_names=[f'j{i}' for i in range(1, 7)],
        units='degrees',
        joints_deg=joints_deg,
        joints_rad=joints_rad,
        host_received_at_utc=snap.get('host_received_at_utc'),
        data_age_sec=snap.get('data_age_sec'),
    )


@router.get('/tcp', response_model=TcpResponse)
def get_robot_tcp(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    valid = bool(snap.get('connected')) and not bool(snap.get('stale', True))
    return TcpResponse(
        request_id=ctx.request_id,
        connected=bool(snap.get('connected')),
        stale=bool(snap.get('stale', True)),
        host_freshness=snap.get('host_freshness', 'unavailable'),
        controller_freshness=snap.get('controller_freshness', 'unknown'),
        units={'position': 'millimetres', 'orientation': 'degrees'},
        tcp_mm_deg=snap.get('tcp_mm_deg') if valid else None,
        tool_id=snap.get('tool_id'),
        workobject_id=snap.get('workobject_id'),
        tool_offset_mm_deg=snap.get('tool_offset_mm_deg') if valid else None,
        wobj_offset_mm_deg=snap.get('wobj_offset_mm_deg') if valid else None,
        euler_convention_verified=False,
        host_received_at_utc=snap.get('host_received_at_utc'),
        data_age_sec=snap.get('data_age_sec'),
    )


@router.get('/flange', response_model=FlangeResponse)
def get_robot_flange(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    valid = bool(snap.get('connected')) and not bool(snap.get('stale', True))
    joints = snap.get('joints_deg') if valid else None
    fk_flange = None
    if joints is not None and container.fr5_model is not None:
        t = container.fr5_model.flange_transform(joints, flange_offset_z_m=FLANGE_OFFSET_Z_M)
        xyz_mm = [round(float(v * 1000.0), 3) for v in t[:3, 3]]
        rpy_deg = [round(float(v), 3) for v in matrix_to_euler_extrinsic_xyz(t[:3, :3])]
        fk_flange = xyz_mm + rpy_deg
    return FlangeResponse(
        request_id=ctx.request_id,
        connected=bool(snap.get('connected')),
        stale=bool(snap.get('stale', True)),
        host_freshness=snap.get('host_freshness', 'unavailable'),
        units={'position': 'millimetres', 'orientation': 'degrees'},
        sdk_flange_pose_mm_deg=snap.get('flange_pose_mm_deg') if valid else None,
        fk_flange_pose_mm_deg=fk_flange,
        flange_offset_z_m=FLANGE_OFFSET_Z_M,
        fk_provenance='fairino5_v6.urdf + wrist3_link.STL (+Z 0.099 m)',
        euler_convention_verified=False,
        host_received_at_utc=snap.get('host_received_at_utc'),
        data_age_sec=snap.get('data_age_sec'),
    )


@router.get('/diagnostics', response_model=DiagnosticsResponse)
def get_robot_diagnostics(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    snap = container.state_cache.snapshot()
    return DiagnosticsResponse(
        request_id=ctx.request_id,
        connected=bool(snap.get('connected')),
        stale=bool(snap.get('stale', True)),
        driver=snap.get('driver', container.config['driver']),
        host_freshness=snap.get('host_freshness', 'unavailable'),
        controller_freshness=snap.get('controller_freshness', 'unknown'),
        end_to_end_latency=snap.get('end_to_end_latency', 'unknown'),
        main_error_code=snap.get('main_error_code'),
        sub_error_code=snap.get('sub_error_code'),
        emergency_stop=snap.get('emergency_stop'),
        collision_detected=snap.get('collision_detected'),
        safety_stop0=snap.get('safety_stop0'),
        safety_stop1=snap.get('safety_stop1'),
        diagnostics=list(snap.get('diagnostics') or ()),
        note=snap.get('note', ''),
        cache_disclaimer=snap.get('cache_disclaimer', ''),
    )


@router.get('/description', response_model=RobotDescriptionResponse)
def get_robot_description(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    model = container.fr5_model
    if model is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail='URDF model assets are unavailable.',
        )
    pkg_root = model.urdf.parent.parent
    joints = []
    for idx, ((parent, child, orig, axis), lim) in enumerate(zip(model.joints, model.joint_limits_rad)):
        xyz, rpy = _matrix_to_xyz_rpy(orig)
        joints.append(
            JointDescription(
                name=f'j{idx + 1}',
                parent_link=parent,
                child_link=child,
                axis=[float(v) for v in axis],
                origin_xyz=xyz,
                origin_rpy=rpy,
                limit_lower_deg=round(math.degrees(lim[0]), 2) if lim else None,
                limit_upper_deg=round(math.degrees(lim[1]), 2) if lim else None,
            )
        )
    links = []
    for link_name, mesh_path, vis_orig, scale in model.visuals:
        rel_mesh = Path(mesh_path).relative_to(pkg_root).as_posix()
        xyz, rpy = _matrix_to_xyz_rpy(vis_orig)
        links.append(
            LinkVisualAsset(
                link_name=link_name,
                mesh_url=f'/assets/fairino_description/{rel_mesh}',
                origin_xyz=xyz,
                origin_rpy=rpy,
                scale=[float(v) for v in scale],
            )
        )
    return RobotDescriptionResponse(
        request_id=ctx.request_id,
        robot_name=model.robot_name,
        urdf_url='/assets/fairino_description/urdf/fairino5_v6.urdf',
        coordinate_frame='base_link (Z-up, right-handed; Three.js loader must map Z-up to Y-up or rotate root -90 deg X)',
        joint_order=[0, 1, 2, 3, 4, 5],
        joint_names=[f'j{i}' for i in range(1, 7)],
        units={
            'api_joints': 'degrees',
            'urdf_joints': 'radians',
            'api_cartesian_position': 'millimetres',
            'api_cartesian_orientation': 'degrees',
            'urdf_scene': 'metres',
        },
        flange_offset_z_m=FLANGE_OFFSET_Z_M,
        euler_convention_verified=False,
        joints=joints,
        links=links,
    )


@router.post('/connect', response_model=ConnectionActionResponse)
async def connect_robot(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_connection_control(ctx)
    try:
        snap = await asyncio.to_thread(container.telemetry_service.connect)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f'Failed to connect robot driver: {exc}',
        ) from exc
    return ConnectionActionResponse(
        request_id=ctx.request_id,
        action='connect',
        connected=bool(snap.get('connected')),
        driver=snap.get('driver', container.config['driver']),
        stale=bool(snap.get('stale', True)),
        message='Connected (read-only)' if snap.get('driver') == 'fairino' else 'Connected (mock simulation)',
    )


@router.post('/disconnect', response_model=ConnectionActionResponse)
async def disconnect_robot(
    container: AppContainer = Depends(get_container),
    ctx: RequestContext = Depends(get_request_context),
):
    container.authorizer.authorize_connection_control(ctx)
    try:
        snap = await asyncio.to_thread(container.telemetry_service.disconnect)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f'Failed to disconnect robot driver: {exc}',
        ) from exc
    return ConnectionActionResponse(
        request_id=ctx.request_id,
        action='disconnect',
        connected=bool(snap.get('connected')),
        driver=snap.get('driver', container.config['driver']),
        stale=bool(snap.get('stale', True)),
        message='Disconnected',
    )
