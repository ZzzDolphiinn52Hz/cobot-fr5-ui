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
    expect(posts[0].body).toEqual({ source: 'live', object_id: 'red_01', color: 'red', pick_position_m: [0.3, 0.05, 0.04], place_position_m: [0.3, -0.1, 0.04] });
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

  describe('unstable camera ids (re-match by colour + position)', () => {
    const changeTo = (id: string, position: number[]) => { snapshot = real({}, [detection({ object_id: id, base_position_m: position })]); };
    const wait = { timeout: 4000 };

    it('keeps the locked object selected and plans after its id changes but position is the same', async () => {
      snapshot = real({}, [detection({ object_id: '42c98e93:9760:1' })]);
      render(<TaskControl />);
      fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
      await screen.findByRole('option', { name: /42c98e93:9760:1/ });
      fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: '42c98e93:9760:1' } });
      await screen.findByTestId('live-lock');
      expect(screen.queryByTestId('live-rematched')).not.toBeInTheDocument();

      changeTo('42c98e93:9770:1', [0.3, 0.05, 0.04]);
      await screen.findByTestId('live-rematched', {}, wait);
      expect(screen.getByTestId('live-matched')).toHaveTextContent('42c98e93:9770:1');
      expect(screen.getByTestId('live-matched')).toHaveTextContent('[0.300, 0.050, 0.040]');
      // The locked entry stays in the dropdown and stays selected although its id left the snapshot.
      expect(screen.getByRole('option', { name: /42c98e93:9760:1 · red · locked/ })).toBeInTheDocument();
      const button = screen.getByRole('button', { name: 'Plan Task' });
      expect(button).toBeEnabled();
      fireEvent.click(button);
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toMatchObject({ source: 'live', object_id: '42c98e93:9760:1', color: 'red', pick_position_m: [0.3, 0.05, 0.04] });
    });

    it('disables Plan when the position moves more than 10 mm', async () => {
      render(<TaskControl />);
      fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
      await screen.findByRole('option', { name: /red_01/ });
      fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'red_01' } });
      await screen.findByTestId('live-lock');
      changeTo('red_01:9781:1', [0.315, 0.05, 0.04]);
      await waitFor(() => expect(screen.getByTestId('live-matched')).toHaveTextContent('none within 10 mm'), wait);
      expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent(/moved more than 10 mm/);
      expect(screen.getByTestId('live-lock')).toHaveTextContent('[0.300, 0.050, 0.040]');
    });

    it('disables Plan when two same-colour detections are within 10 mm', async () => {
      render(<TaskControl />);
      fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
      await screen.findByRole('option', { name: /red_01/ });
      fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'red_01' } });
      await screen.findByTestId('live-lock');
      snapshot = real({}, [detection({ object_id: 'a:1:1', base_position_m: [0.304, 0.05, 0.04] }), detection({ object_id: 'a:1:2', base_position_m: [0.296, 0.05, 0.04] })]);
      await waitFor(() => expect(screen.getByTestId('live-matched')).toHaveTextContent('ambiguous'), wait);
      expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled();
    });

    it('ignores a nearby detection of another colour', async () => {
      render(<TaskControl />);
      fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
      await screen.findByRole('option', { name: /red_01/ });
      fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'red_01' } });
      await screen.findByTestId('live-lock');
      snapshot = real({}, [detection({ object_id: 'b:1:1', class_name: 'blue' })]);
      await waitFor(() => expect(screen.getByTestId('live-matched')).toHaveTextContent('none within 10 mm'), wait);
      expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled();
    });

    it('still blocks planning when calibration is lost after the id change', async () => {
      render(<TaskControl />);
      fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
      await screen.findByRole('option', { name: /red_01/ });
      fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'red_01' } });
      await screen.findByTestId('live-lock');
      snapshot = real({ calibration_valid: false }, [detection({ object_id: 'red_01:9770:1' })]);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Plan Task' })).toBeDisabled(), wait);
    });

    it('shows the backend matched position and re-matched note after planning', async () => {
      render(<TaskControl />);
      fireEvent.change(screen.getByLabelText('Task source'), { target: { value: 'live' } });
      await screen.findByRole('option', { name: /red_01/ });
      fireEvent.change(screen.getByDisplayValue('Select object'), { target: { value: 'red_01' } });
      await screen.findByTestId('live-lock');
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
        if (init?.method === 'POST') return json({ plan, live_match: { object_id: 'red_01:9770:1', requested_object_id: 'red_01', base_position_m: [0.304, 0.05, 0.04], distance_m: 0.004, rematched: true } });
        if (url.includes('/tasks/execution')) return json({ execution: null });
        return json(snapshot);
      }));
      fireEvent.click(screen.getByRole('button', { name: 'Plan Task' }));
      const note = await screen.findByTestId('plan-match');
      expect(note).toHaveTextContent('[0.304, 0.050, 0.040]');
      expect(note).toHaveTextContent('4.0 mm');
      expect(note).toHaveTextContent('re-matched');
    });
  });
});
