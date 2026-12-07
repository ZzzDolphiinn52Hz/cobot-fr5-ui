import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskControl } from '../pages/TaskControl';
import { useUiStore } from '../stores/uiStore';

const detection = (over = {}) => ({
  object_id: 'red_01', class_name: 'red', position_m: [0, 0.1, 0.4], position_semantics: 'visible_surface_sample',
  base_position_m: [0.3, 0.05, 0.04], depth_valid: true, grasp_candidate_valid: false, ...over,
});
const real = (over = {}, objects = [detection()]) => ({
  schema_version: '0.3', source: 'gateway/vision', sequence: 1, timestamp: 1, timestamp_clock: 'ros',
  frame_id: 'camera_color_optical_frame', stale: false, calibration_valid: true, calibration_id: 'cal-test-01', objects, ...over,
});
const plan = { task_plan_id: 'p1', expires_at: '2099-01-01T00:00:00Z', stages: [{ name: 'Pre-grasp', trajectory: [] }] };

describe('Task Control live camera source (M4.2b)', () => {
  let posts: { url: string; body: Record<string, unknown> }[];
  let snapshot: ReturnType<typeof real>;
  beforeEach(() => {
    posts = []; snapshot = real();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (init?.method === 'POST') { posts.push({ url, body: JSON.parse(String(init.body)) }); return json({ plan }); }
      if (url.includes('/tasks/execution')) return json({ execution: null });
      return json(snapshot);
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); useUiStore.setState({ taskVisionSource: 'real', ghostJointsDeg: null }); });

  const selectLive = async () => {
    render(<TaskControl />);
    fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
    await screen.findByRole('option', { name: /red_01/ });
    fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'red_01' } });
    await screen.findByTestId('live-pick');
  };

  it('lists real detections and shows calibration state plus the tolerance label', async () => {
    await selectLive();
    const panel = screen.getByTestId('live-pick');
    expect(panel).toHaveTextContent('calibration_valid=true');
    expect(panel).toHaveTextContent('calibration_id=cal-test-01');
    expect(panel).toHaveTextContent('[0.300, 0.050, 0.040]');
    expect(screen.getByText('Camera calibration tolerance ~8 mm, simulation only')).toBeInTheDocument();
    expect(screen.queryByLabelText('Pick X')).not.toBeInTheDocument();
  });

  it('sends source=live, the detection base_position_m as pick and the user place', async () => {
    await selectLive();
    const button = screen.getByRole('button', { name: 'Plan Task' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].url).toBe('/api/v1/tasks/plans');
    expect(posts[0].body).toEqual({ source: 'live', object_id: 'red_01', pick_position_m: [0.3, 0.05, 0.04], place_position_m: [0.3, -0.1, 0.04] });
  });

  it.each([
    ['calibration invalid', { calibration_valid: false }],
    ['missing calibration id', { calibration_id: null }],
    ['stale snapshot', { stale: true }],
  ])('disables Plan when %s', async (_name, over) => {
    snapshot = real(over);
    await selectLive();
    expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('disables Plan for a detection without valid depth or base position', async () => {
    snapshot = real({}, [detection({ depth_valid: false, base_position_m: null })]);
    await selectLive();
    expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled();
  });

  it('does not offer the mock vision objects as live detections', async () => {
    snapshot = real({ simulation: true, source: 'telekin/mock-vision' });
    render(<TaskControl />);
    fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
    await waitFor(() => expect(screen.getByTestId('live-pick')).toBeInTheDocument());
    expect(screen.queryByRole('option', { name: /red_01/ })).not.toBeInTheDocument();
  });

  it('leaves the manual path on the real source with typed pick XYZ', async () => {
    render(<TaskControl />);
    expect(screen.getByLabelText('Pick X')).toBeInTheDocument();
    expect(screen.queryByTestId('live-pick')).not.toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'virtual_red_01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan Task' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ object_id: 'virtual_red_01', pick_position_m: [0.28, 0.08, 0.04], place_position_m: [0.3, -0.1, 0.04] });
  });
});
