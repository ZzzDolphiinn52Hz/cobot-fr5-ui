import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskControl } from '../pages/TaskControl';
import { isSimulatedSnapshot } from '../hooks/useVisionSnapshot';
import { useUiStore } from '../stores/uiStore';

const object = (over = {}) => ({
  object_id: 'sim_red_01', class_name: 'red', color: 'red', dimensions_m: [0.04, 0.04, 0.04], position_m: [0.4, 0.1, 0.2],
  base_position_m: [0.4, 0.1, 0.2], orientation_xyzw: [0, 0, 0, 1], state: 'available', revision: 1,
  position_semantics: 'simulated_object_center', depth_valid: false, grasp_candidate_valid: false, ...over,
});
const sim = (objects = [object()], over = {}) => ({
  schema_version: '0.5', source: 'simulated', sequence: 1, timestamp: 1, timestamp_clock: 'ros', frame_id: 'base_link',
  stale: false, calibration_valid: false, calibration_id: null, objects, ...over,
});
const plan = { task_plan_id: 'p1', expires_at: '2099-01-01T00:00:00Z', stages: [{ name: 'Pre-grasp', trajectory: [] }] };

describe('Task Control simulated vision (M4.2a)', () => {
  let posts: { url: string; body: Record<string, unknown> }[];
  let snapshot: ReturnType<typeof sim>;
  beforeEach(() => {
    posts = []; snapshot = sim();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      if (init?.method === 'POST') { posts.push({ url, body: JSON.parse(String(init.body)) }); return json({ plan }); }
      if (url.includes('source=simulated')) return json(snapshot);
      if (url.includes('/tasks/execution')) return json({ execution: null });
      return json({ schema_version: '0.3', source: 'telekin/mock-vision', sequence: 1, timestamp: 1, timestamp_clock: 'host', frame_id: 'camera', stale: false, calibration_valid: false, calibration_id: null, objects: [], simulation: true });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); useUiStore.setState({ taskVisionSource: 'real', ghostJointsDeg: null }); });

  const pickSimulated = async () => {
    render(<TaskControl />);
    fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'simulated' } });
    await screen.findByRole('option', { name: /sim_red_01/ });
    fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'sim_red_01' } });
  };

  it('defaults to the manual M4.1 path and keeps editable pick XYZ', () => {
    render(<TaskControl />);
    expect(screen.getByLabelText('Pick X')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Virtual red object' })).toBeInTheDocument();
    expect(useUiStore.getState().taskVisionSource).toBe('real');
  });

  it('auto-displays the Gateway pick pose read-only and sends only object_id and place_position_m', async () => {
    await pickSimulated();
    expect(useUiStore.getState().taskVisionSource).toBe('simulated');
    const pick = await screen.findByTestId('sim-pick');
    expect(pick).toHaveTextContent('[0.400, 0.100, 0.200]');
    expect(pick).toHaveTextContent('depth_valid=false');
    expect(pick).toHaveTextContent('calibration_valid=false');
    expect(screen.queryByLabelText('Pick X')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Plan Task' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].url).toBe('/api/v1/tasks/plans');
    expect(posts[0].body).toEqual({ object_id: 'sim_red_01', place_position_m: [0.3, -0.1, 0.04] });
  });

  it('manual mode still sends the typed pick XYZ', async () => {
    render(<TaskControl />);
    fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'virtual_red_01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan Task' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ object_id: 'virtual_red_01', pick_position_m: [0.28, 0.08, 0.04], place_position_m: [0.3, -0.1, 0.04] });
  });

  it('disables planning for stale or attached simulated objects', async () => {
    snapshot = sim([object({ state: 'attached' })]);
    await pickSimulated();
    await screen.findByTestId('sim-pick');
    expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled();
    expect(screen.getByText(/Attached object: sim_red_01 \(Gateway registry\)/)).toBeInTheDocument();
  });

  it('rejects non-0.5 or malformed simulated snapshots', () => {
    expect(isSimulatedSnapshot(sim())).toBe(true);
    expect(isSimulatedSnapshot({ ...sim(), schema_version: '0.3' })).toBe(false);
    expect(isSimulatedSnapshot({ ...sim(), source: 'real' })).toBe(false);
    expect(isSimulatedSnapshot(sim([object({ dimensions_m: [0.04] })]))).toBe(false);
  });

  it('lists a nine-stage plan with the leading Home stage and its empty trajectory', async () => {
    const point = (t: number) => ({ time_from_start_sec: t, positions_deg: [0, 0, 0, 0, 0, 0] });
    const nine = { ...plan, stages: ['Home', 'Pre-grasp', 'Approach', 'Grasp', 'Lift', 'Transfer', 'Place', 'Release', 'Retreat']
      .map(name => ({ name, trajectory: ['Home', 'Grasp', 'Release'].includes(name) ? [] : [point(0), point(1)] })) };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (init?.method === 'POST') return json({ plan: nine });
      if (url.includes('source=simulated')) return json(snapshot);
      if (url.includes('/tasks/execution')) return json({ execution: null });
      return json({ schema_version: '0.3', source: 'telekin/mock-vision', sequence: 1, timestamp: 1, timestamp_clock: 'host', frame_id: 'camera', stale: false, calibration_valid: false, calibration_id: null, objects: [], simulation: true });
    }));
    render(<TaskControl />);
    fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'virtual_red_01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan Task' }));
    expect(await screen.findByText('1. Home · 0 points')).toBeInTheDocument();
    expect(screen.getByText('2. Pre-grasp · 2 points')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
  });
});
