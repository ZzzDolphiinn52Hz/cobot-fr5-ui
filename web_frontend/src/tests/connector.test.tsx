import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { Connector } from '../pages/Connector';
import { Sidebar } from '../components/layout/Sidebar';
import { useRobotStore } from '../stores/robotStore';

describe('Robot Connector Page & Navigation', () => {
  beforeEach(() => {
    useRobotStore.setState({
      systemInfo: null,
      status: {
        ...useRobotStore.getState().status,
        connected: true,
        stale: false,
        driver: 'fairino',
        controller_ip: '192.168.58.2',
      },
    });
  });

  it('places Connector navigation item directly before Settings in Sidebar', () => {
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Sidebar />
      </MemoryRouter>,
    );

    const links = screen.getAllByRole('link');
    const labels = links.map((l) => l.textContent?.trim());
    const connectorIdx = labels.indexOf('Connector');
    const settingsIdx = labels.indexOf('Settings');

    expect(connectorIdx).toBeGreaterThan(-1);
    expect(settingsIdx).toBe(connectorIdx + 1);
    expect(links[connectorIdx]).toHaveAttribute('href', '/connector');
  });

  it('shows minimal brand logo tiles and resolves compatible driver when selecting another cobot', async () => {
    render(<Connector />);

    expect(screen.getAllByRole('img', { name: /Universal Robots logo/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('img', { name: /KUKA logo/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('img', { name: /ABB Robotics logo/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('img', { name: /ROS 2 \/ MoveIt 2 logo/i }).length).toBeGreaterThanOrEqual(1);

    // Search for Universal Robots
    const search = screen.getByLabelText(/Search robot connectors/i);
    fireEvent.change(search, { target: { value: 'UR5e' } });

    const urCard = screen.getByRole('button', { name: /Universal Robots/i });
    fireEvent.click(urCard);

    // Auto-resolved driver and default endpoint update immediately
    expect(screen.getByText('ur_rtde')).toBeInTheDocument();
    expect(screen.getByLabelText(/PolyScope Controller IP/i)).toHaveValue('192.168.1.102');
    expect(screen.getByLabelText(/^Port$/i)).toHaveValue('30004');

    // Trigger UI preview driver switch
    fireEvent.click(screen.getByRole('button', { name: /Select & Switch Driver \(ur_rtde\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/UI Preview ·/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Reset to Backend Driver/i })).toBeInTheDocument();
  });

  it('filters by ROS 2 category and previews generated robot_config.yaml binding', () => {
    render(<Connector />);

    fireEvent.click(screen.getByRole('tab', { name: /ROS 2/i }));
    const rosCard = screen.getByRole('button', { name: /ROS 2 \/ MoveIt 2/i });
    expect(rosCard).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^FAIRINO logo FAIRINO$/i })).not.toBeInTheDocument();

    fireEvent.click(rosCard);
    fireEvent.click(screen.getByRole('button', { name: /Preview robot_config\.yaml/i }));

    expect(screen.getByText(/driver: "ros2"/i)).toBeInTheDocument();
    expect(screen.getByText(/driver_module: "telekin\.drivers\.ros2_gateway"/i)).toBeInTheDocument();
  });
});
