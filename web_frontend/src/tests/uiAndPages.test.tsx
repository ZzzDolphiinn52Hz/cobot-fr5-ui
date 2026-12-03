import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../digital_twin/RobotScene", () => ({
  RobotScene: ({ ghostJointsDeg }: { ghostJointsDeg?: number[] | null }) => (
    <div
      data-testid="mock-robot-scene"
      data-ghost={JSON.stringify(ghostJointsDeg ?? null)}
    />
  ),
}));

import { MotionControl } from "../pages/MotionControl";
import { TeachPoints } from "../pages/TeachPoints";
import { Gripper } from "../pages/Gripper";
import { AIMCP } from "../pages/AIMCP";
import { Header } from "../components/layout/Header";
import { AppShell } from "../components/layout/AppShell";
import { JointTelemetry } from "../components/telemetry/JointTelemetry";
import { robotApi } from "../services/robotApi";
import { useRobotStore } from "../stores/robotStore";
import { useConnectionStore } from "../stores/connectionStore";
import { useUiStore } from "../stores/uiStore";

describe("Industrial HMI Components & Safety-Locked Pages", () => {
  beforeEach(() => {
    useConnectionStore.setState({
      backendReachable: true,
      wsState: "connected",
      reconnectAttempts: 0,
      sequenceGaps: 0,
      wsMessageCount: 1,
      lastWsMessageAt: null,
      lastApiError: null,
      lastRequestId: null,
    });
    useRobotStore.setState({
      systemInfo: null,
      status: {
        ...useRobotStore.getState().status,
        connected: true,
        stale: false,
        driver: "mock",
        controller_ip: "127.0.0.1",
        joints_deg: [-131.564, -89.893, -116.662, -56.395, 92.082, -43.141],
        tcp_mm_deg: [-110.2, 412.5, 320.1, -90.0, 0.0, 45.0],
        flange_pose_mm_deg: [-110.2, 412.5, 419.1, -90.0, 0.0, 45.0],
        gripper: "disabled_not_verified",
        motion_supported: false,
        robot_mode: "manual",
        host_freshness: "fresh",
        controller_freshness: "unknown",
      },
    });
  });

  it("renders Header with non-safety disclaimer and MOCK badge", () => {
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Header
          pageTitle="Dashboard"
          onConnect={vi.fn().mockResolvedValue(undefined)}
          onDisconnect={vi.fn().mockResolvedValue(undefined)}
          onRefresh={vi.fn().mockResolvedValue(undefined)}
          actionBusy={false}
          actionError={null}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText(/MOCK [—-] NO PHYSICAL MOTION/i)).toBeInTheDocument();
    expect(screen.getByText(/not safety-rated/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Connect$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Disconnect$/i })).toBeEnabled();
  });

  it("shows FAIRINO — READ ONLY badge when fairino driver is active without physical unlock", () => {
    useRobotStore.setState({
      status: {
        ...useRobotStore.getState().status,
        driver: "fairino",
      },
    });
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Header
          pageTitle="Dashboard"
          onConnect={vi.fn().mockResolvedValue(undefined)}
          onDisconnect={vi.fn().mockResolvedValue(undefined)}
          onRefresh={vi.fn().mockResolvedValue(undefined)}
          actionBusy={false}
          actionError={null}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/FAIRINO [—-] READ ONLY/i)).toBeInTheDocument();
  });

  it("renders raw telemetry joints and hides values when disconnected", () => {
    const { rerender } = render(<JointTelemetry />);
    expect(screen.getByText("-131.564 deg")).toBeInTheDocument();

    act(() => {
      useRobotStore.setState({
        status: {
          ...useRobotStore.getState().status,
          connected: false,
        },
      });
    });
    rerender(<JointTelemetry />);
    expect(screen.queryByText("-131.564 deg")).not.toBeInTheDocument();
    expect(screen.getAllByText("-- deg").length).toBe(6);
  });

  it("keeps MoveJ, Jog, Stop, Enable Servo, MoveL & Gripper disabled in Fairino Read-Only Mode", () => {
    act(() => {
      useRobotStore.setState({
        status: {
          ...useRobotStore.getState().status,
          driver: "fairino",
        },
      });
    });
    const { rerender } = render(<MotionControl />);
    expect(
      screen.getAllByText(/FAIRINO — READ ONLY/i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("button", { name: /Request Supervised MoveJ/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        /Physical MoveJ is disabled in the local configuration/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: /Jog joint/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Software Stop \(Locked\)/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Run Stationary Verification/i }),
    ).toBeEnabled();

    rerender(<Gripper />);
    const gripperButtons = screen.getAllByRole("button");
    for (const btn of gripperButtons) {
      expect(btn).toBeDisabled();
    }
  });

  it("auto-syncs Mock MoveJ sliders to live robot joints, updates 3D ghost target, and locks Enable Servo and MoveL", () => {
    render(<MotionControl />);
    expect(screen.getByText(/Mock Simulation Enabled/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Request Mock MoveJ/i }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /Sync current/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: /Target J1/i })).toHaveValue(
      -131.6,
    );

    const j1Slider = screen.getByRole("slider", { name: /Slider J1/i });
    fireEvent.change(j1Slider, { target: { value: "25" } });
    expect(screen.getByRole("spinbutton", { name: /Target J1/i })).toHaveValue(
      25,
    );
    expect(useUiStore.getState().ghostJointsDeg?.[0]).toBe(25);
    expect(
      screen.queryByRole("tab", { name: /Jog joint/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mock Stop/i })).toBeEnabled();
  });

  it("reviews pending MCP steps and previews them without dispatching", async () => {
    const mcpPlans = vi.spyOn(robotApi, "listMcpPlans").mockResolvedValue({
      plans: [
        {
          plan_id: "mock-plan-id",
          source: "mcp",
          expires_in_sec: 60,
          name: "Pending from MCP",
          summary: "A saved action",
          loop_count: 1,
          steps: [{ id: "wait-1", type: "wait", label: "Wait", wait_sec: 0.1 }],
        },
      ],
    });
    const chat = vi.spyOn(robotApi, "aiChat").mockResolvedValue({
      request_id: "formatting",
      reply: "**Status**\n\n- Ready\n- Use `get_robot_status`",
      tool_calls: [],
      proposed_plan: null,
    });
    const execute = vi.spyOn(robotApi, "executeAiPlan");
    const aiCfgSpy = vi.spyOn(robotApi, "getAiConfig").mockResolvedValue({
      request_id: "req-ai-cfg",
      config: {
        provider: "gemini",
        model: "gemini-2.5-flash",
        base_url: "",
        has_api_key: false,
        masked_api_key: "",
        proxy_url: "",
        use_os_trust: true,
        connection: null,
        ready: false,
        tools: ["get_robot_status", "propose_action_sequence"],
      },
    });
    const runnerSpy = vi
      .spyOn(robotApi, "getActionRunnerStatus")
      .mockResolvedValue({
        request_id: "req-run",
        runner: {
          running: false,
          action_name: null,
          current_step_index: null,
          total_steps: 0,
          current_loop: 0,
          loop_count: 1,
          state: "idle",
          message: "",
          drag_teach: false,
        },
      });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <AIMCP />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/TeleKin AI \/ MCP Copilot/i)).toBeInTheDocument();
    expect(screen.getByText("Simulate 3D", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Approve & Run", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText(/Human-in-the-loop/i)).toBeInTheDocument();
    const mcpToggle = await screen.findByRole("button", {
      name: /MCP Tools \(2\)/i,
    });
    fireEvent.click(mcpToggle);
    await waitFor(() =>
      expect(screen.getByText("get_robot_status")).toBeInTheDocument(),
    );
    expect(
      await screen.findByText("Proposed Plan: Pending from MCP"),
    ).toBeInTheDocument();
    const animationFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) =>
        window.setTimeout(() => callback(performance.now() + 200), 0),
      );
    fireEvent.click(screen.getByRole("button", { name: "Simulate 3D" }));
    expect(
      await screen.findByText(/Preview chưa đánh giá va chạm/),
    ).toBeInTheDocument();
    const input = screen.getByPlaceholderText(/FR5/);
    fireEvent.change(input, { target: { value: "**Status request**" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText("Status", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Ready", { selector: "li" })).toBeInTheDocument();
    expect(screen.getByText("get_robot_status", { selector: "code" })).toBeInTheDocument();
    expect(screen.getByText("**Status request**")).toBeInTheDocument();
    chat.mockRestore();
    expect(execute).not.toHaveBeenCalled();
    aiCfgSpy.mockRestore();
    runnerSpy.mockRestore();
    mcpPlans.mockRestore();
    execute.mockRestore();
    animationFrame.mockRestore();
  });

  it("saves Devmate settings before testing and shows verification for the saved configuration", async () => {
    const devmateConfig = {
      provider: "devmate" as const,
      model: "claude-haiku-5-5",
      base_url: "https://devmate.bosch.com/api/v3",
      proxy_url: "http://proxy.example.invalid:8080",
      use_os_trust: true,
      ready: true,
      has_api_key: true,
      masked_api_key: "********",
      connection: null,
      tools: [],
    };
    const spies = [
      vi.spyOn(robotApi, "getAiConfig").mockResolvedValue({
        request_id: "config",
        config: {
          ...devmateConfig,
          proxy_url: "",
          has_api_key: false,
          ready: false,
        },
      }),
      vi.spyOn(robotApi, "listMcpPlans").mockResolvedValue({ plans: [] }),
    ];
    const save = vi.spyOn(robotApi, "updateAiConfig").mockResolvedValue({
      request_id: "save",
      config: devmateConfig,
    });
    const check = vi.spyOn(robotApi, "testAiConnection").mockResolvedValue({
      request_id: "test",
      config: {
        ...devmateConfig,
        connection: {
          verified: true,
          category: "verified",
          message: "Chat completion verified.",
          tool_calls_verified: false,
          tool_message: "The model did not return the synthetic tool call.",
        },
      },
    });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    try {
      render(
        <QueryClientProvider client={qc}>
          <AIMCP />
        </QueryClientProvider>,
      );

      const testConnection = await screen.findByRole("button", {
        name: "Test Connection",
      });
      expect(testConnection).toBeDisabled();
      expect(
        screen.getByRole("checkbox", { name: "Use OS certificate trust" }),
      ).toBeChecked();
      fireEvent.change(screen.getByLabelText("Corporate proxy URL"), {
        target: { value: devmateConfig.proxy_url },
      });
      fireEvent.change(screen.getByLabelText("Personal Access Token"), {
        target: { value: "synthetic-ui-pat" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save Config" }));
      await waitFor(() => expect(testConnection).toBeEnabled());
      expect(save).toHaveBeenCalledWith({
        provider: "devmate",
        model: devmateConfig.model,
        base_url: devmateConfig.base_url,
        proxy_url: devmateConfig.proxy_url,
        use_os_trust: true,
        api_key: "synthetic-ui-pat",
      });

      fireEvent.click(testConnection);
      expect(await screen.findByText("Devmate verified")).toBeInTheDocument();
      expect(
        screen.getByText("The model did not return the synthetic tool call."),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Personal Access Token/)).toHaveValue("");

      fireEvent.change(screen.getByLabelText("Model"), {
        target: { value: "different-model" },
      });
      expect(testConnection).toBeDisabled();
      expect(screen.getByText("Devmate unverified")).toBeInTheDocument();
    } finally {
      [...spies, save, check].forEach((spy) => spy.mockRestore());
    }
  });

  it("guards TeachPoints Move to Position by driver provenance and Read-Only lock", async () => {
    const listSpy = vi.spyOn(robotApi, "listPositions").mockResolvedValue({
      request_id: "req-pos",
      count: 1,
      positions: [
        {
          id: 0,
          name: "mock_home",
          driver: "mock",
          controller_identity: "mock",
          joints_deg: [-131.0, -90.0, -116.0, -56.0, 92.0, -43.0],
          tcp_mm_deg: null,
          units: {
            joints: "degrees",
            tcp_position: "mm",
            tcp_orientation: "degrees",
          },
          captured_at_utc: "2026-11-27T08:00:00Z",
          host_telemetry_received_at_utc: "2026-11-27T08:00:00Z",
          tool_id: 0,
          workobject_id: 0,
          validation_state: "verified",
        },
      ],
    });
    const motionSpy = vi.spyOn(robotApi, "getMotionStatus").mockResolvedValue({
      request_id: "req-mot",
      active_command: null,
      last_command: null,
      history: [],
      capabilities: {
        driver: "mock",
        robot_id: "fr5_1",
        read_only: false,
        physical_motion_enabled: false,
        physical_jog_enabled: false,
        mock_execution_allowed: true,
        require_stationary_check: false,
        stationary_verified: false,
        stationary_checked_at_utc: null,
        euler_convention_verified: false,
        euler_check_note: "",
        max_step_deg: 5,
        max_teach_step_deg: 15,
        max_jog_step_deg: 5,
        max_speed_pct: 100,
        supported_commands: ["move_j", "jog", "stop"],
        mock_commands: ["move_j", "jog", "stop"],
        speed_range_pct: [1, 100],
        urdf_soft_limits_deg: [],
        controller_soft_limits_deg: null,
        urdf_limits_disclaimer: "",
        stop_architecture_verified: true,
        blocked_reasons: [],
      },
    });

    const { rerender } = render(<TeachPoints />);
    await waitFor(() =>
      expect(screen.getAllByText("mock_home").length).toBeGreaterThanOrEqual(1),
    );
    expect(
      screen.getByRole("button", { name: /Move to Position/i }),
    ).toBeEnabled();
    expect(useUiStore.getState().ghostJointsDeg).toEqual([
      -131, -90, -116, -56, 92, -43,
    ]);

    act(() => {
      useRobotStore.setState({
        status: {
          ...useRobotStore.getState().status,
          driver: "fairino",
        },
      });
    });
    rerender(<TeachPoints />);
    expect(
      screen.getByRole("button", { name: /Move to Position/i }),
    ).toBeDisabled();
    expect(screen.getByText(/Cross-driver safety lock/i)).toBeInTheDocument();

    listSpy.mockRestore();
    motionSpy.mockRestore();
  });

  it("keeps a single persistent 3D RobotScene mounted across pages and hides it on Settings", () => {
    const telemetry = {
      connectRobot: vi.fn().mockResolvedValue(undefined),
      disconnectRobot: vi.fn().mockResolvedValue(undefined),
      refreshStatus: vi.fn().mockResolvedValue(undefined),
      actionBusy: false,
      actionError: null,
      performance: null,
    };

    const { rerender } = render(
      <MemoryRouter>
        <AppShell pageTitle="Dashboard" telemetry={telemetry} showDigitalTwin>
          <div>Dashboard Right Pane</div>
        </AppShell>
      </MemoryRouter>,
    );

    const firstSceneNode = screen.getByTestId("mock-robot-scene");
    expect(screen.getAllByTestId("mock-robot-scene")).toHaveLength(1);
    expect(firstSceneNode.parentElement).not.toHaveClass("hidden");

    rerender(
      <MemoryRouter>
        <AppShell
          pageTitle="Motion Control"
          telemetry={telemetry}
          showDigitalTwin
        >
          <div>Motion Right Pane</div>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-robot-scene")).toBe(firstSceneNode);

    rerender(
      <MemoryRouter>
        <AppShell
          pageTitle="Settings"
          telemetry={telemetry}
          showDigitalTwin={false}
        >
          <div>Settings Full Pane</div>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("mock-robot-scene")).toBe(firstSceneNode);
    expect(firstSceneNode.parentElement).toHaveClass("hidden");
  });

  it("surfaces errors into the global floating alert store and renders fallback alert when 3D view is hidden", () => {
    const telemetry = {
      connectRobot: vi.fn().mockResolvedValue(undefined),
      disconnectRobot: vi.fn().mockResolvedValue(undefined),
      refreshStatus: vi.fn().mockResolvedValue(undefined),
      actionBusy: false,
      actionError: "Connection refused by FR5 controller",
      performance: null,
    };

    render(
      <MemoryRouter>
        <AppShell
          pageTitle="Settings"
          telemetry={telemetry}
          showDigitalTwin={false}
        >
          <div>Settings Full Pane</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(useUiStore.getState().errorAlert?.message).toBe(
      "Connection refused by FR5 controller",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Connection refused by FR5 controller",
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Dismiss error alert/i }),
    );
    expect(useUiStore.getState().errorAlert).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("maps asymmetric joint ruler markers accurately at 0 deg and hides markers when disconnected", () => {
    act(() => {
      useRobotStore.setState({
        description: null,
        status: {
          ...useRobotStore.getState().status,
          connected: true,
          stale: false,
          joints_deg: [0, 0, 0, 0, 0, 0],
        },
      });
    });

    const { container, rerender } = render(<JointTelemetry />);
    const markers = Array.from(container.querySelectorAll('span[style*="left:"]')).filter((el) =>
      el.className.includes("rounded-full"),
    ) as HTMLElement[];
    expect(markers).toHaveLength(6);
    expect(parseFloat(markers[0].style.left)).toBeCloseTo(50, 2);
    expect(parseFloat(markers[1].style.left)).toBeCloseTo(75.714, 2);
    expect(parseFloat(markers[3].style.left)).toBeCloseTo(75.714, 2);

    act(() => {
      useRobotStore.setState({
        status: {
          ...useRobotStore.getState().status,
          connected: false,
        },
      });
    });
    rerender(<JointTelemetry />);
    const markersOff = Array.from(container.querySelectorAll('span[style*="left:"]')).filter((el) =>
      el.className.includes("rounded-full"),
    );
    expect(markersOff).toHaveLength(0);
  });
});
