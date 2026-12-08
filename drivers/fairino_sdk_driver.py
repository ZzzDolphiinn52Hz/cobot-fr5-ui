from datetime import datetime, timezone
import http.client
import math
import socket
import ssl
import sys
import time
import xmlrpc.client
from pathlib import Path
from typing import Any

from frontend.fr5_kinematics import FLANGE_OFFSET_Z_M, compare_fk_vs_sdk_pose
from interfaces.robot_interface import RobotInterface, RobotStatus


class SDKControllerError(RuntimeError):
    """The controller/SDK returned a nonzero result code."""

    def __init__(self, operation, code):
        self.operation, self.code = operation, code
        super().__init__(f'{operation}: controller error code {code}')


class SDKTransportError(RuntimeError):
    """The SDK read raised or returned an unusable transport response."""


class _BoundedXMLRPCTransport(xmlrpc.client.Transport):
    """XML-RPC transport enforcing a finite socket timeout without global socket state mutation."""

    def __init__(self, timeout_sec: float = 2.5):
        super().__init__()
        self.timeout_sec = max(0.5, float(timeout_sec))

    def make_connection(self, host):
        if self._connection and host == self._connection[0]:
            return self._connection[1]
        chost, self._extra_headers, _ = self.get_host_info(host)
        conn = http.client.HTTPConnection(chost, timeout=self.timeout_sec)
        self._connection = (host, conn)
        return conn


class FairinoSDKDriver(RobotInterface):
    """FAIRINO driver: defaults to READ-ONLY; supports gated Phase 3.2 supervised MoveJ + TCP 8080 Stop."""

    supports_fast_status = True

    def __init__(self, ip, sdk_path=None, rpc_kwargs=None, motion_config=None, read_only=True):
        self.ip, self.sdk_path = ip, sdk_path
        self.rpc_kwargs = dict(rpc_kwargs or {})
        self.motion_config = dict(motion_config or {})
        self.read_only = bool(read_only)
        self.physical_movej_enabled = (
            not self.read_only and bool(self.motion_config.get('physical_movej_enabled', False))
        )
        self.physical_jog_enabled = (
            not self.read_only and bool(self.motion_config.get('physical_jog_enabled', False))
        )
        self.physical_movel_enabled = (
            not self.read_only and bool(self.motion_config.get('physical_movel_enabled', False))
        )
        self.physical_service_controls_enabled = (
            not self.read_only and bool(self.motion_config.get('physical_service_controls_enabled', False))
        )
        unrestricted = bool(self.motion_config.get('unrestricted_limits', False))
        self.max_jog_step_deg = max(
            0.2,
            min(30.0 if unrestricted else 5.0, float(self.motion_config.get('max_jog_step_deg', 5.0))),
        )
        self.rpc_timeout_sec = max(0.5, min(10.0, float(self.motion_config.get('rpc_timeout_sec', 2.5))))
        self.blend_t_ms = max(0.0, min(500.0, float(self.motion_config.get('blend_t_ms', 0.0))))

        self.robot = None
        self.sdk_version = None
        self.controller_version = None
        self._last_cnde_frame_cnt: int | None = None
        self._last_cnde_advance_mono: float | None = None
        self._cnde_rx_packets: int = 0

    @staticmethod
    def _validate_six(values, name):
        try:
            items = tuple(float(values[i]) for i in range(6))
        except (TypeError, ValueError, IndexError, KeyError) as exc:
            raise SDKTransportError(f'{name}: expected six numeric values') from exc
        if hasattr(values, '__len__') and len(values) != 6:
            raise SDKTransportError(f'{name}: expected six values')
        if not all(map(math.isfinite, items)):
            raise SDKTransportError(f'{name}: nonfinite data')
        return items

    @classmethod
    def _six(cls, result, name):
        if not isinstance(result, (list, tuple)) or len(result) != 2:
            raise SDKTransportError(f'{name}: unexpected SDK response {result!r}')
        code, values = result
        if code != 0:
            raise SDKControllerError(name, code)
        if not isinstance(values, (list, tuple)) or len(values) != 6:
            raise SDKTransportError(f'{name}: expected six values')
        return cls._validate_six(values, name)

    @classmethod
    def _optional_six(cls, packet, attr):
        raw = getattr(packet, attr, None)
        if raw is None:
            return None
        try:
            if len(raw) != 6:
                return None
            values = tuple(float(raw[i]) for i in range(6))
        except (TypeError, ValueError, IndexError):
            return None
        return values if all(map(math.isfinite, values)) else None

    def _read_six(self, method, name, *, flat=False):
        try:
            result = method()
        except Exception as exc:
            raise SDKTransportError(f'{name}: transport/read failure: {exc}') from exc
        if flat and isinstance(result, (list, tuple)) and len(result) == 7:
            result = (result[0], result[1:])
        return self._six(result, name)

    @staticmethod
    def _coded(value, labels):
        try:
            code = int(value)
        except (TypeError, ValueError):
            return None, None
        return code, labels.get(code, f'unknown ({code})')

    @staticmethod
    def _binary(value):
        try:
            code = int(value)
        except (TypeError, ValueError):
            return None
        return bool(code) if code in (0, 1) else None

    def _extract_realtime_values(self, packet):
        mode_code, mode = self._coded(getattr(packet, 'robot_mode', None), {0: 'automatic', 1: 'manual'})
        state_code, state = self._coded(
            getattr(packet, 'robot_state', None), {1: 'stopped', 2: 'running', 3: 'paused', 4: 'drag'}
        )
        program_code, program = self._coded(
            getattr(packet, 'program_state', None), {1: 'stopped', 2: 'running', 3: 'paused'}
        )
        values = dict(
            robot_mode=mode,
            robot_mode_code=mode_code,
            robot_state=state,
            robot_state_code=state_code,
            program_state=program,
            program_state_code=program_code,
            enabled=self._binary(getattr(packet, 'rbtEnableState', None)),
            motion_complete=self._binary(getattr(packet, 'motion_done', None)),
            emergency_stop=self._binary(getattr(packet, 'EmergencyStop', None)),
            collision_detected=self._binary(getattr(packet, 'collisionState', None)),
            safety_stop0=self._binary(getattr(packet, 'safety_stop0_state', None)),
            safety_stop1=self._binary(getattr(packet, 'safety_stop1_state', None)),
            flange_pose_mm_deg=self._optional_six(packet, 'flange_cur_pos'),
            tool_offset_mm_deg=self._optional_six(packet, 'toolCoord'),
            wobj_offset_mm_deg=self._optional_six(packet, 'wobjCoord'),
        )
        for dst, attr in (
            ('main_error_code', 'main_code'),
            ('sub_error_code', 'sub_code'),
            ('tool_id', 'tool'),
            ('workobject_id', 'user'),
            ('gripper_motion_status', 'gripper_motiondone'),
            ('gripper_position_pct', 'gripper_position'),
            ('gripper_fault', 'gripper_fault'),
        ):
            raw = getattr(packet, attr, None)
            if raw is not None:
                values[dst] = int(raw)
        resolved_frame = self._resolve_controller_frame(packet)
        if resolved_frame is not None:
            values['controller_frame'] = resolved_frame
        ft = self._optional_six(packet, 'ft_sensor_data')
        if ft is not None:
            values['ft_sensor_data'] = ft
        return values

    def _resolve_controller_frame(self, packet) -> int | None:
        raw = getattr(packet, 'frame_cnt', None)
        if raw is not None:
            try:
                cnt = int(raw)
                if cnt > 0:
                    return cnt
            except (TypeError, ValueError):
                pass
        # Real FAIRINO SDK V2.3.2 DEFAULT_CNDE_STATES omits frame_cnt (stays 0), so fall back
        # to the monotonic count of genuine CNDE output packets parsed from TCP port 20005.
        if self._cnde_rx_packets > 0:
            return self._cnde_rx_packets
        if raw is not None:
            try:
                return int(raw)
            except (TypeError, ValueError):
                return None
        return None

    def _install_cnde_packet_counter(self):
        cnde = getattr(self.robot, '_cnde_client', None)
        parse_fn = getattr(cnde, '_parse_cnde_state_data', None)
        if cnde is None or not callable(parse_fn) or getattr(parse_fn, '_fr5_rx_wrapped', False):
            return

        def _counted_parse(*args, **kwargs):
            result = parse_fn(*args, **kwargs)
            self._cnde_rx_packets += 1
            return result

        _counted_parse._fr5_rx_wrapped = True
        try:
            cnde._parse_cnde_state_data = _counted_parse
        except Exception:
            pass

    def _cnde_healthy(self, packet):
        err_flag = getattr(self.robot, '_com_err_flag', None)
        if isinstance(err_flag, (list, tuple)) and err_flag and err_flag[0] != 0:
            return False
        populated = (
            getattr(packet, 'program_state', 0) in (1, 2, 3)
            or getattr(packet, 'robot_state', 0) in (1, 2, 3, 4)
            or getattr(packet, 'year', 0) >= 2000
        )
        return bool(populated)

    def _observe_cnde_freshness(self, packet) -> str:
        """Return 'cnde_frame_cnt_advancing' only if frame_cnt or CNDE packet count advances within 2s."""
        cnt = self._resolve_controller_frame(packet)
        if cnt is None:
            return 'unknown'
        now = time.monotonic()
        if self._last_cnde_frame_cnt is not None and cnt != self._last_cnde_frame_cnt:
            self._last_cnde_frame_cnt = cnt
            self._last_cnde_advance_mono = now
            return 'cnde_frame_cnt_advancing'
        self._last_cnde_frame_cnt = cnt
        if self._last_cnde_advance_mono is not None and (now - self._last_cnde_advance_mono) <= 2.0:
            return 'cnde_frame_cnt_advancing'
        return 'unknown'

    def _read_metadata(self):
        getter = getattr(self.robot, 'GetSDKVersion', None)
        if not callable(getter):
            return
        try:
            result = getter()
            if isinstance(result, (list, tuple)) and len(result) == 2 and result[0] == 0:
                versions = result[1]
                if isinstance(versions, (list, tuple)):
                    self.sdk_version = str(versions[0]) if versions else None
                    self.controller_version = str(versions[1]) if len(versions) > 1 else None
        except Exception:
            pass  # Metadata is optional and must not make connection fail.

    def _is_sdk_rpc_wrapper(self, robot=None) -> bool:
        target = self.robot if robot is None else robot
        return isinstance(getattr(target, 'robot', None), xmlrpc.client.ServerProxy)

    def _cnde_channel_connected(self, robot=None) -> bool:
        target = self.robot if robot is None else robot
        if target is None:
            return False
        if getattr(target, 'is_connect', True) is False:
            return False
        if hasattr(target, '_cnde_client'):
            cnde_client = getattr(target, '_cnde_client', None)
            if cnde_client is None or getattr(cnde_client, '_tcp_socket', None) is None:
                return False
        return True

    def _wait_for_cnde_ready(self, timeout_sec: float = 0.6) -> bool:
        deadline = time.monotonic() + max(0.0, float(timeout_sec))
        while True:
            if not self._cnde_channel_connected():
                return False
            try:
                res = self._read_cnde_packet()
                if isinstance(res, (list, tuple)) and len(res) == 2 and res[0] == 0 and self._cnde_healthy(res[1]):
                    return True
            except Exception:
                pass
            if time.monotonic() >= deadline:
                return False
            time.sleep(0.05)

    def connect(self):
        if self.robot is not None:
            return
        if self.sdk_path:
            path = Path(self.sdk_path).expanduser().resolve()
            if not (path / 'fairino').is_dir():
                raise RuntimeError('sdk_path must be the parent directory of fairino/')
            if str(path) not in sys.path:
                sys.path.insert(0, str(path))
        from fairino import Robot

        max_cnde_attempts = 2
        for attempt in range(max_cnde_attempts):
            self._cnde_rx_packets = 0
            self.robot = Robot.RPC(self.ip, **self.rpc_kwargs)
            self._last_cnde_frame_cnt = None
            self._last_cnde_advance_mono = None
            self.sdk_version = None
            self.controller_version = None
            try:
                if self._is_sdk_rpc_wrapper():
                    if not self._cnde_channel_connected():
                        self.disconnect()
                        if attempt + 1 < max_cnde_attempts:
                            time.sleep(0.4)
                            continue
                        raise SDKTransportError(
                            f'FAIRINO CNDE real-time channel (TCP port 20005) failed to connect on {self.ip}. '
                            'Close any other client using the FR5 controller (e.g. ROS 2 driver) and retry Connect.'
                        )
                    self._install_cnde_packet_counter()
                    if not self._wait_for_cnde_ready(timeout_sec=0.6):
                        self.disconnect()
                        if attempt + 1 < max_cnde_attempts:
                            time.sleep(0.4)
                            continue
                        raise SDKTransportError(
                            f'FAIRINO CNDE channel on {self.ip}:20005 connected but did not deliver valid real-time state.'
                        )
                self._read_metadata()
                self.get_status(fast=False)
                return
            except Exception:
                self.disconnect()
                raise

    def disconnect(self):
        self._last_cnde_frame_cnt = None
        self._last_cnde_advance_mono = None
        self._cnde_rx_packets = 0
        self.sdk_version = None
        self.controller_version = None
        robot, self.robot = self.robot, None
        if robot is not None:
            close = getattr(robot, 'CloseRPC', None)
            if callable(close) and not getattr(robot, 'reconnect_flag', False):
                try:
                    close()
                except Exception:
                    pass
            # Vendor CloseRPC() short-circuits with -4 when RPC.is_connect is False and blocks while
            # reconnect_flag is True; always release CNDE/UDP resources explicitly as a safety net.
            stop_ev = getattr(robot, 'stop_event', None)
            if hasattr(stop_ev, 'set'):
                try:
                    stop_ev.set()
                except Exception:
                    pass
            cnde = getattr(robot, '_cnde_client', None)
            if cnde is not None and callable(getattr(cnde, 'close', None)):
                try:
                    cnde.close()
                except Exception:
                    pass
                try:
                    robot._cnde_client = None
                except Exception:
                    pass
            udp = getattr(robot, '_udp_client', None)
            if udp is not None and callable(getattr(udp, 'close', None)):
                try:
                    udp.close()
                except Exception:
                    pass
                try:
                    robot._udp_client = None
                except Exception:
                    pass

    def get_status(self, fast=False):
        if self.robot is None:
            return RobotStatus(
                False,
                'fairino',
                note='Disconnected; ' + ('supervised MoveJ unlocked when connected' if self.physical_movej_enabled else 'read-only'),
                controller_ip=self.ip,
                stale=True,
                end_to_end_latency='unknown',
            )
        values = {}
        diagnostics = []
        joints = None
        tcp = None
        telemetry_source = 'xmlrpc'
        controller_freshness = 'unknown'
        sdk_proxy = self._is_sdk_rpc_wrapper()
        # The vendor wrapper waits indefinitely while its reconnect flag is set.
        # Its real-time accessor only returns this local CNDE packet.
        getter = self._read_cnde_packet if sdk_proxy else getattr(self.robot, 'GetRobotRealTimeState', None)

        if fast and callable(getter):
            try:
                result = getter()
                if isinstance(result, (list, tuple)) and len(result) == 2:
                    if result[0] != 0:
                        raise SDKControllerError('GetRobotRealTimeState', result[0])
                    packet = result[1]
                    if self._cnde_healthy(packet):
                        cached_joints = self._optional_six(packet, 'jt_cur_pos')
                        cached_tcp = self._optional_six(packet, 'tl_cur_pos')
                        if cached_joints is not None and cached_tcp is not None:
                            joints = cached_joints
                            tcp = cached_tcp
                            values = self._extract_realtime_values(packet)
                            telemetry_source = 'cnde_cache'
                            controller_freshness = self._observe_cnde_freshness(packet)
            except SDKControllerError as exc:
                diagnostics.append(str(exc))
            except Exception as exc:
                diagnostics.append(f'Cached real-time state unavailable: {exc}')

        if joints is None or tcp is None:
            if sdk_proxy:
                with self._new_bounded_proxy() as proxy:
                    joints = self._read_six(lambda: proxy.GetActualJointPosDegree(1), 'GetActualJointPosDegree', flat=True)
                    tcp = self._read_six(lambda: proxy.GetActualTCPPose(1), 'GetActualTCPPose', flat=True)
            else:
                joints = self._read_six(self.robot.GetActualJointPosDegree, 'GetActualJointPosDegree')
                tcp = self._read_six(self.robot.GetActualTCPPose, 'GetActualTCPPose')
            telemetry_source = 'xmlrpc'
            if callable(getter):
                try:
                    result = getter()
                    if not isinstance(result, (list, tuple)) or len(result) != 2:
                        raise SDKTransportError(f'unexpected response {result!r}')
                    if result[0] != 0:
                        raise SDKControllerError('GetRobotRealTimeState', result[0])
                    if self._cnde_healthy(result[1]):
                        values = self._extract_realtime_values(result[1])
                        controller_freshness = self._observe_cnde_freshness(result[1])
                except SDKControllerError as exc:
                    diagnostics.append(str(exc))
                except Exception as exc:
                    diagnostics.append(f'Optional real-time state unavailable: {exc}')
            else:
                diagnostics.append('GetRobotRealTimeState is unsupported by this SDK variant.')

        if sdk_proxy and not values:
            diagnostics.append(
                'CNDE real-time state (port 20005) unavailable; robot state/mode/servo status are unknown. '
                'Disconnect and reconnect to restore CNDE.'
            )
        if controller_freshness == 'unknown':
            diagnostics.append('Controller packet freshness is not exposed or static in this read.')
        mode_note = (
            'Supervised Phase 3.2 MoveJ gated by software interlocks (not safety-rated).'
            if self.physical_movej_enabled
            else 'Read-only SDK telemetry; software diagnostics are not safety-rated.'
        )
        return RobotStatus(
            connected=True,
            driver='fairino',
            joints_deg=joints,
            tcp_mm_deg=tcp,
            note=mode_note,
            controller_ip=self.ip,
            sdk_version=self.sdk_version,
            controller_version=self.controller_version,
            motion_supported=self.physical_movej_enabled or self.physical_jog_enabled,
            host_received_at_utc=datetime.now(timezone.utc).isoformat(),
            data_age_sec=0.0,
            stale=False,
            controller_freshness=controller_freshness,
            telemetry_source=telemetry_source,
            end_to_end_latency='unknown',
            diagnostics=tuple(diagnostics),
            **values,
        )

    def _read_cnde_packet(self):
        if getattr(self.robot, 'reconnect_flag', False):
            raise SDKTransportError('CNDE is reconnecting.')
        return 0, self.robot.robot_state_pkg

    def read_gripper_motion_feedback(self) -> dict[str, int | None] | None:
        """Return bounded motion and current-position feedback for the gripper."""
        robot = self.robot
        if robot is None or not self.physical_service_controls_enabled:
            return None
        position_result = None
        if isinstance(getattr(robot, 'robot', None), xmlrpc.client.ServerProxy):
            with self._new_bounded_proxy(timeout_sec=0.5) as proxy:
                result = proxy.GetGripperMotionDone()
                try:
                    position_result = proxy.GetGripperCurPosition()
                except Exception:
                    # Motion feedback remains useful when an older controller does
                    # not expose the current-position RPC.
                    position_result = None
            if not isinstance(result, (tuple, list)) or len(result) != 3:
                return None
            rc, fault, status = result
        else:
            read = getattr(robot, 'GetGripperMotionDone', None)
            if not callable(read):
                return None
            result = read()
            if not isinstance(result, (tuple, list)) or len(result) != 2:
                return None
            rc, feedback = result
            if not isinstance(feedback, (tuple, list)) or len(feedback) != 2:
                return None
            fault, status = feedback
            read_position = getattr(robot, 'GetGripperCurPosition', None)
            if callable(read_position):
                try:
                    position_result = read_position()
                except Exception:
                    position_result = None
        if rc == 0 and isinstance(fault, int) and isinstance(status, int) and 0 <= status <= 255:
            position_fault = None
            position_pct = None
            if isinstance(position_result, (tuple, list)) and len(position_result) == 3:
                position_rc, raw_position_fault, raw_position = position_result
                if (
                    position_rc == 0
                    and isinstance(raw_position_fault, int)
                    and isinstance(raw_position, int)
                    and 0 <= raw_position <= 100
                ):
                    position_fault = raw_position_fault
                    position_pct = raw_position
            return {
                'fault': fault,
                'status': status,
                'position_fault': position_fault,
                'position_pct': position_pct,
            }
        return None

    def _new_bounded_proxy(self, *, timeout_sec: float | None = None) -> xmlrpc.client.ServerProxy:
        return xmlrpc.client.ServerProxy(
            f'http://{self.ip}:20003',
            transport=_BoundedXMLRPCTransport(self.rpc_timeout_sec if timeout_sec is None else timeout_sec),
        )

    def _send_stop_tcp_8080(self) -> int:
        """Send out-of-band Stop command over dedicated TCP 8080 socket with strict finite timeout.

        Mirrors Robot.py:3108 & :14981 (`StopMove`) without sharing XML-RPC proxy or mutating global socket timeout.
        """
        robot = self.robot
        if robot is None:
            raise RuntimeError('Fairino controller is disconnected')

        # If running against FakeSDK or simplified test double without live XML-RPC ServerProxy:
        inner_proxy = getattr(robot, 'robot', None)
        if inner_proxy is None:
            stop_move_fn = getattr(robot, 'StopMove', None)
            if callable(stop_move_fn):
                return int(stop_move_fn())
            stop_motion_fn = getattr(robot, 'StopMotion', None)
            if callable(stop_motion_fn):
                return int(stop_motion_fn())
            raise RuntimeError('Connected SDK test object provides neither StopMove nor StopMotion.')

        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(self.rpc_timeout_sec)
        try:
            mtls_ctx_fn = getattr(robot, '_get_mtls_context', None)
            if getattr(type(robot), 'MTLS_ENABLE', False) and callable(mtls_ctx_fn):
                ctx = mtls_ctx_fn()
                if ctx is None:
                    raise RuntimeError('mTLS context initialization failed for TCP 8080 Stop.')
                hostname = getattr(type(robot), 'MTLS_SERVER_HOSTNAME', '')
                sock = ctx.wrap_socket(sock, server_hostname=hostname) if hostname else ctx.wrap_socket(sock)

            sock.connect((self.ip, 8080))
            sock.sendall(b'/f/bIII0III102III4IIIStopIII/b/f')
            response = sock.recv(1024).decode('utf-8', errors='replace')
            parts = response.split('III')
            if len(parts) == 6 and parts[4] == '1':
                return 0
            return -1
        except (OSError, ssl.SSLError) as exc:
            raise SDKTransportError(f'Out-of-band TCP 8080 Stop failed: {exc}') from exc
        finally:
            try:
                sock.close()
            except Exception:
                pass

    def stop_out_of_band(self) -> int:
        """Preemptively stop active motion without acquiring telemetry/polling worker locks."""
        if not (self.physical_movej_enabled or self.physical_jog_enabled or self.physical_movel_enabled):
            self._blocked()
        return self._send_stop_tcp_8080()

    def verify_stationary(self, fr5_model=None) -> dict[str, Any]:
        """Run stationary verification on connected hardware without moving any axis."""
        if self.robot is None:
            raise RuntimeError('Controller must be connected before running stationary verification.')

        status = self.get_status(fast=False)
        if status.robot_state is None or status.motion_complete is None or status.enabled is None:
            raise RuntimeError(
                'Real-time controller state (CNDE port 20005) is unavailable '
                f'(state={status.robot_state}, motion_done={status.motion_complete}, enabled={status.enabled}). '
                'Disconnect and reconnect the FAIRINO controller before running verification.'
            )
        if status.robot_state != 'stopped' or status.motion_complete is not True:
            raise RuntimeError(
                f'Robot must be stationary before verification (state={status.robot_state}, motion_done={status.motion_complete}).'
            )

        # 1. Check CNDE packet liveliness across 150ms
        cnde_liveliness = status.controller_freshness
        sdk_proxy = self._is_sdk_rpc_wrapper()
        getter = self._read_cnde_packet if sdk_proxy else getattr(self.robot, 'GetRobotRealTimeState', None)
        if callable(getter):
            time.sleep(0.16)
            fast_res = getter()
            if isinstance(fast_res, (list, tuple)) and len(fast_res) == 2 and fast_res[0] == 0:
                cnde_liveliness = self._observe_cnde_freshness(fast_res[1])

        # 2. Query controller joint soft limits if available
        soft_limits_deg: list[tuple[float, float]] | None = None
        limit_note = 'GetJointSoftLimitDeg unavailable or returned error; fallback to URDF envelope.'
        inner_proxy = getattr(self.robot, 'robot', None)
        soft_fn = getattr(inner_proxy, 'GetJointSoftLimitDeg', None) if inner_proxy is not None else getattr(self.robot, 'GetJointSoftLimitDeg', None)
        if callable(soft_fn):
            try:
                if inner_proxy is not None:
                    res = self._new_bounded_proxy().GetJointSoftLimitDeg(1)
                else:
                    res = soft_fn(1)
                if isinstance(res, (list, tuple)) and len(res) >= 13 and int(res[0]) == 0:
                    vals = [float(res[i]) for i in range(1, 13)]
                    soft_limits_deg = [(vals[2 * j], vals[2 * j + 1]) for j in range(6)]
                    limit_note = 'Controller joint soft limits retrieved via GetJointSoftLimitDeg(1).'
                elif isinstance(res, (list, tuple)) and len(res) == 2 and int(res[0]) == 0 and len(res[1]) == 12:
                    vals = [float(v) for v in res[1]]
                    soft_limits_deg = [(vals[2 * j], vals[2 * j + 1]) for j in range(6)]
                    limit_note = 'Controller joint soft limits retrieved via GetJointSoftLimitDeg(1).'
            except Exception as exc:
                limit_note = f'GetJointSoftLimitDeg query failed ({exc}); using tighter URDF bounds.'

        # 3. Query controller ForwardKin at stationary pose
        fk_note = 'Controller GetForwardKin skipped/unsupported.'
        fk_pose_mm_deg = None
        fk_fn = getattr(self.robot, 'GetForwardKin', None)
        if callable(fk_fn) and status.joints_deg is not None:
            try:
                res = self._new_bounded_proxy().GetForwardKin(list(status.joints_deg)) if inner_proxy is not None else fk_fn(list(status.joints_deg))
                if isinstance(res, (list, tuple)) and int(res[0]) == 0:
                    if len(res) == 7:
                        fk_pose_mm_deg = [round(float(res[i]), 3) for i in range(1, 7)]
                    elif len(res) == 2 and isinstance(res[1], (list, tuple)) and len(res[1]) == 6:
                        fk_pose_mm_deg = [round(float(v), 3) for v in res[1]]
                    fk_note = 'Controller GetForwardKin queried cleanly.'
            except Exception as exc:
                fk_note = f'GetForwardKin failed: {exc}'

        # 4. Compare URDF FK vs SDK/Controller pose across Euler conventions (diagnostic for MoveL prep)
        euler_check: dict[str, Any] = {
            'verified': False,
            'best_convention': None,
            'translation_residual_mm': None,
            'rotation_residual_deg': None,
            'note': 'Euler check skipped (no FR5Model or SDK pose).',
        }
        if fr5_model is not None and status.joints_deg is not None and (status.flange_pose_mm_deg or status.tcp_mm_deg):
            sdk_pose = status.flange_pose_mm_deg or status.tcp_mm_deg
            use_tool_offset = status.tool_offset_mm_deg if (status.flange_pose_mm_deg is None) else None
            use_tool_id = 0 if status.flange_pose_mm_deg is not None else status.tool_id
            candidates = []
            for conv in ('extrinsic_xyz', 'intrinsic_zyx'):
                try:
                    cmp = compare_fk_vs_sdk_pose(
                        fr5_model,
                        status.joints_deg,
                        sdk_pose,
                        tool_id=use_tool_id,
                        workobject_id=0 if status.flange_pose_mm_deg is not None else status.workobject_id,
                        tool_offset_mm_deg=use_tool_offset,
                        flange_offset_z_m=FLANGE_OFFSET_Z_M,
                        euler_convention=conv,
                    )
                    if cmp.get('comparable'):
                        candidates.append((conv, cmp))
                except Exception:
                    pass
            if candidates:
                best_conv, best_cmp = min(candidates, key=lambda item: item[1]['rotation_residual_deg'])
                verified_euler = not bool(best_cmp.get('mismatch_flagged', True))
                euler_check = {
                    'verified': verified_euler,
                    'best_convention': best_conv,
                    'translation_residual_mm': best_cmp.get('translation_residual_mm'),
                    'rotation_residual_deg': best_cmp.get('rotation_residual_deg'),
                    'note': (
                        f'Matched {best_conv} within {best_cmp["rotation_residual_deg"]} deg / {best_cmp["translation_residual_mm"]} mm.'
                        if verified_euler
                        else f'Best fit {best_conv}: {best_cmp["rotation_residual_deg"]} deg rot, {best_cmp["translation_residual_mm"]} mm trans (MoveL stays locked).'
                    ),
                }
            else:
                euler_check['note'] = 'Non-base tool/workobject active; Euler comparison deferred (MoveL stays locked).'

        # 5. Dry-fire out-of-band TCP 8080 Stop probe on stationary robot (no physical motion)
        stop_channel_ok = False
        stop_note = ''
        try:
            stop_rc = self._send_stop_tcp_8080()
            stop_channel_ok = stop_rc == 0
            stop_note = f'Out-of-band TCP 8080 StopMove dry-fire returned rc={stop_rc}.'
        except Exception as exc:
            stop_note = f'Out-of-band Stop probe failed: {exc}'

        return {
            'verified': bool(
                status.connected
                and stop_channel_ok
                and status.robot_state == 'stopped'
                and status.motion_complete is True
                and status.enabled is not None
            ),
            'checked_at_utc': datetime.now(timezone.utc).isoformat(),
            'controller_ip': self.ip,
            'joints_deg': list(status.joints_deg) if status.joints_deg else None,
            'tcp_mm_deg': list(status.tcp_mm_deg) if status.tcp_mm_deg else None,
            'controller_fk_pose_mm_deg': fk_pose_mm_deg,
            'fk_note': fk_note,
            'euler_check': euler_check,
            'cnde_liveliness': cnde_liveliness,
            'controller_soft_limits_deg': soft_limits_deg,
            'limit_note': limit_note,
            'stop_channel_ok': stop_channel_ok,
            'stop_note': stop_note,
            'enabled': status.enabled,
            'robot_mode': status.robot_mode,
        }

    def _resolve_frame_ids(self, tool_id=None, workobject_id=None) -> tuple[int, int]:
        """Resolve tool/workobject IDs from live CNDE active frame when omitted.

        FAIRINO XML-RPC GetForwardKin/GetInverseKin always compute in the controller's
        currently active tool and workobject frame. Passing tool=0 while the controller
        has tool=1 active triggers SDK error 154 / controller fault 1/1.
        """
        active_tool = None
        active_user = None
        if tool_id is None or workobject_id is None:
            try:
                getter = (
                    self._read_cnde_packet
                    if self._is_sdk_rpc_wrapper()
                    else getattr(self.robot, 'GetRobotRealTimeState', None)
                )
                if callable(getter):
                    res = getter()
                    if isinstance(res, (list, tuple)) and len(res) == 2 and res[0] == 0 and self._cnde_healthy(res[1]):
                        pkt = res[1]
                        raw_tool = getattr(pkt, 'tool', None)
                        raw_user = getattr(pkt, 'user', None)
                        if raw_tool is not None:
                            active_tool = int(raw_tool)
                        if raw_user is not None:
                            active_user = int(raw_user)
            except Exception:
                pass
        resolved_tool = int(tool_id) if tool_id is not None else (active_tool if active_tool is not None else 0)
        resolved_user = int(workobject_id) if workobject_id is not None else (active_user if active_user is not None else 0)
        return resolved_tool, resolved_user

    def move_joints(self, joints_deg, speed_pct: float = 10.0, **kwargs) -> int:
        if not self.physical_movej_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')

        target = [float(v) for v in joints_deg]
        if len(target) != 6 or not all(math.isfinite(v) for v in target):
            raise ValueError('move_joints requires 6 finite joint degrees')
        vel = float(speed_pct)
        if not math.isfinite(vel) or not (0.0 < vel <= 100.0):
            raise ValueError('speed_pct must be in (0, 100]')

        safety_fn = getattr(self.robot, 'GetSafetyCode', None)
        if callable(safety_fn):
            sc = int(safety_fn())
            if sc != 0:
                return sc

        tool_id, user_id = self._resolve_frame_ids(kwargs.get('tool_id'), kwargs.get('workobject_id'))
        blend_t = float(kwargs.get('blend_t_ms', self.blend_t_ms))

        # Direct bounded XML-RPC call when talking to real RPC object so Robot.py's
        # `while flag: except socket.error` retry loop can NEVER hang or double-send MoveJ.
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            proxy = self._new_bounded_proxy()
            fk_ret = proxy.GetForwardKin(target)
            if not isinstance(fk_ret, (list, tuple)) or len(fk_ret) < 7 or int(fk_ret[0]) != 0:
                code = int(fk_ret[0]) if isinstance(fk_ret, (list, tuple)) and fk_ret else -1
                return code
            desc_pos = [float(fk_ret[i]) for i in range(1, 7)]
            rc = proxy.MoveJ(
                target,
                desc_pos,
                tool_id,
                user_id,
                vel,
                0.0,
                100.0,
                [0.0, 0.0, 0.0, 0.0],
                blend_t,
                0,
                [0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            )
            return int(rc)

        # FakeSDK / test harness path
        return int(self.robot.MoveJ(target, tool_id, user_id, vel=vel, blendT=blend_t))

    def _blocked(self):
        raise RuntimeError('Physical commands are intentionally blocked in Phase 3.2 supervised read-only / gated mode.')

    def get_motion_capabilities(self):
        cmds = []
        if self.physical_movej_enabled:
            cmds.append('move_j')
        if self.physical_jog_enabled:
            cmds.append('jog')
        if self.physical_movel_enabled:
            cmds.append('move_l')
        if self.physical_service_controls_enabled:
            cmds.extend(['enable', 'disable', 'reset_error'])
        if cmds:
            cmds.append('stop')
        return {
            'driver': 'fairino',
            'physical_motion_enabled': self.physical_movej_enabled,
            'physical_jog_enabled': self.physical_jog_enabled,
            'physical_movel_enabled': self.physical_movel_enabled,
            'physical_service_controls_enabled': self.physical_service_controls_enabled,
            'supported_commands': cmds,
            'stop_architecture_verified': False,
        }

    def start_jog(self, axis: int, direction: int, step: float, frame: str = 'joint', speed_pct: float = 10.0) -> int:
        if not self.physical_jog_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')
        ref_map = {'joint': 0, 'base': 2, 'tool': 4, 'workobject': 8}
        if frame not in ref_map:
            raise ValueError(f'Unsupported jog frame {frame!r}')
        if frame != 'joint' and not self.physical_movel_enabled:
            raise ValueError('Cartesian jog requires physical_movel_enabled=True.')
        ax = int(axis)
        if not 1 <= ax <= 6:
            raise ValueError('Jog axis must be in 1..6')
        sdk_dir = 1 if int(direction) >= 0 else 0
        max_dis = float(step)
        vel = float(speed_pct)
        if not math.isfinite(max_dis) or not (0.0 < max_dis <= self.max_jog_step_deg):
            raise ValueError(f'Jog step must be in (0, {self.max_jog_step_deg}]')
        if not math.isfinite(vel) or not (0.0 < vel <= 100.0):
            raise ValueError('Jog speed must be in (0, 100]')

        safety_fn = getattr(self.robot, 'GetSafetyCode', None)
        if callable(safety_fn):
            sc = int(safety_fn())
            if sc != 0:
                return sc

        ref = ref_map[frame]
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            # Direct Robot.py:3346 RPC signature without while-flag retry loop
            return int(self._new_bounded_proxy().StartJOG(ref, ax, sdk_dir, vel, 100.0, max_dis))
        return int(self.robot.StartJOG(ref, ax, sdk_dir, max_dis, vel=vel, acc=100.0))

    def stop_jog(self, frame: str = 'joint') -> int:
        if not (
            self.physical_jog_enabled
            or self.physical_movej_enabled
            or self.physical_movel_enabled
            or self.physical_service_controls_enabled
        ):
            self._blocked()
        return self._send_stop_tcp_8080()

    def move_home(self):
        self._blocked()

    def open_gripper(self):
        if not self.physical_service_controls_enabled:
            self._blocked()
        return self.move_gripper(0.0)

    def close_gripper(self):
        if not self.physical_service_controls_enabled:
            self._blocked()
        return self.move_gripper(100.0)

    def activate_gripper(self, index: int = 2, action: int = 1) -> int:
        if not self.physical_service_controls_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            return int(self._new_bounded_proxy().ActGripper(int(index), int(action)))
        return int(self.robot.ActGripper(int(index), int(action)))

    def move_gripper(self, pos_pct: float, speed_pct: float = 50.0, force_pct: float = 50.0, index: int = 2) -> int:
        if not self.physical_service_controls_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')
        pos = max(0, min(100, int(round(float(pos_pct)))))
        vel = max(1, min(100, int(round(float(speed_pct)))))
        force = max(1, min(100, int(round(float(force_pct)))))
        safety_fn = getattr(self.robot, 'GetSafetyCode', None)
        if callable(safety_fn):
            sc = int(safety_fn())
            if sc != 0:
                return sc
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            proxy = self._new_bounded_proxy()
            # Direct Robot.py:7974 MoveGripper RPC signature (0=Open, 100=Close on ELGPS40-100),
            # followed by ActGripper(index, 1) to trigger immediate execution.
            rc = int(proxy.MoveGripper(int(index), pos, vel, force, 10000, 1, 0, 0.0, 0, 0))
            if rc != 0:
                return rc
            return int(proxy.ActGripper(int(index), 1))
        rc = int(self.robot.MoveGripper(int(index), pos, vel, force, 10000, 1, 0, 0.0, 0, 0))
        if rc != 0:
            return rc
        return int(self.robot.ActGripper(int(index), 1))

    def stop(self):
        return self.stop_out_of_band()

    def move_linear(self, pose_mm_deg, speed_pct=20.0, **kwargs):
        if not self.physical_movel_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')

        desc_pos = [float(v) for v in pose_mm_deg]
        if len(desc_pos) != 6 or not all(math.isfinite(v) for v in desc_pos):
            raise ValueError('move_linear requires 6 finite Cartesian values [x,y,z,rx,ry,rz]')
        vel = float(speed_pct)
        if not math.isfinite(vel) or not (0.0 < vel <= 100.0):
            raise ValueError('speed_pct must be in (0, 100]')

        safety_fn = getattr(self.robot, 'GetSafetyCode', None)
        if callable(safety_fn):
            sc = int(safety_fn())
            if sc != 0:
                return sc

        tool_id, user_id = self._resolve_frame_ids(kwargs.get('tool_id'), kwargs.get('workobject_id'))
        blend_r = float(kwargs.get('blend_r_mm', 0.0))

        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            proxy = self._new_bounded_proxy()
            ik_ret = proxy.GetInverseKin(0, desc_pos, -1)
            if not isinstance(ik_ret, (list, tuple)) or len(ik_ret) < 7 or int(ik_ret[0]) != 0:
                code = int(ik_ret[0]) if isinstance(ik_ret, (list, tuple)) and ik_ret else -1
                return code
            joint_pos = [float(ik_ret[i]) for i in range(1, 7)]
            # Direct Robot.py:3514 RPC signature with non-blocking blendR=0.0
            rc = proxy.MoveL(
                [
                    joint_pos[0], joint_pos[1], joint_pos[2], joint_pos[3], joint_pos[4], joint_pos[5],
                    desc_pos[0], desc_pos[1], desc_pos[2], desc_pos[3], desc_pos[4], desc_pos[5],
                    tool_id, user_id, vel, 0.0, 100.0, blend_r,
                    0, 0.0, 0.0, 0.0, 0.0, 0, 0,
                    0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 100.0, 0,
                ]
            )
            return int(rc)

        return int(self.robot.MoveL(desc_pos, tool_id, user_id, vel=vel, blendR=blend_r))

    def set_speed_override(self, speed_pct):
        self._blocked()

    def set_robot_enable(self, enabled):
        if not self.physical_service_controls_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')
        state = 1 if bool(enabled) else 0
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            return int(self._new_bounded_proxy().RobotEnable(state))
        return int(self.robot.RobotEnable(state))

    def reset_all_error(self):
        if not self.physical_service_controls_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            return int(self._new_bounded_proxy().ResetAllError())
        return int(self.robot.ResetAllError())

    def set_drag_teach(self, enabled: bool) -> int:
        if not self.physical_service_controls_enabled:
            self._blocked()
        if self.robot is None:
            raise RuntimeError('Fairino controller is disconnected')
        state = 1 if bool(enabled) else 0
        inner_proxy = getattr(self.robot, 'robot', None)
        if inner_proxy is not None:
            return int(self._new_bounded_proxy().DragTeachSwitch(state))
        return int(self.robot.DragTeachSwitch(state))
